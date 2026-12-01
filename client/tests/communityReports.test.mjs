import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { normalizeCommunityText, readCommunityPost, reportCommunityPost } from '../src/community.ts';
import { createMemberSessionClient, MemberRequestError } from '../src/memberSession.ts';

const time = '2026-12-02T01:00:00Z';
const post = { id: '92', boardId: '21', boardType: 'topic', boardName: '독서 이야기', work: null, head: 'STORY',
  title: '신고할 게시글', body: '공개 본문', nickname: '작성자', createdAt: time, updatedAt: time, publishedAt: time,
  status: 'PUBLISHED', spoiler: null, hasSpoiler: false, locked: false, mine: false, liked: false, reported: false,
  likeCount: 0, commentCount: 0, images: [], stickers: [] };
const gate = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('신고 API는 사유 다섯 종류와 Unicode 500자·공백 기준을 지키며 접수 응답에 원문을 허용하지 않습니다.', async () => {
  const signal = new AbortController().signal; const calls = [];
  let receipt = { id: '70', reported: true };
  const client = { request: async (path, init) => { calls.push({ path, init }); return receipt; } };
  for (const reason of ['SPAM', 'ABUSE', 'INAPPROPRIATE', 'SPOILER', 'OTHER']) {
    await reportCommunityPost(client, '92', reason, '\u0085 ' + '🙂'.repeat(500) + '\uFEFF', signal);
    assert.deepEqual(JSON.parse(calls.at(-1).init.body), { reason, detail: '🙂'.repeat(500) });
    assert.equal(calls.at(-1).path, '/api/members/community/posts/92/reports');
  }
  await reportCommunityPost(client, '92', 'SPAM', '\u0085\n ', signal);
  assert.equal(JSON.parse(calls.at(-1).init.body).detail, null);
  const before = calls.length;
  for (const [id, reason, detail] of [['0', 'SPAM', ''], ['92', 'INVALID', ''], ['92', 'SPAM', '🙂'.repeat(501)]]) {
    await assert.rejects(reportCommunityPost(client, id, reason, detail, signal));
  }
  assert.equal(calls.length, before);
  for (const invalid of [{ reported: true }, { id: 70, reported: true }, { id: '70', reported: false },
    { id: '70', reported: true, reason: 'SPAM', detail: '타인의 신고 원문' }]) {
    receipt = invalid; await assert.rejects(reportCommunityPost(client, '92', 'SPAM', '', signal), /형식/);
  }
});

test('회원 클라이언트의 CSRF·쿠키 계약으로 201과 중복 200을 처리하고 타인 신고 원문을 상태에 보관하지 않습니다.', async t => {
  const identity = { id: '13', email: 'member@example.test', nickname: '회원', createdAt: time };
  let status = 201; const calls = [];
  const client = createMemberSessionClient('https://community.example.test', async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/session')) return Response.json(identity);
    if (url.endsWith('/csrf')) return Response.json({ token: 'report-csrf', headerName: 'X-CSRF-TOKEN' });
    if (url.includes('/reports')) return Response.json({ id: '70', reported: true }, { status });
    return Response.json({ ...post, reportReason: 'SPAM', reportDetail: '타인의 신고 원문', reporterId: '999' });
  });
  t.after(() => client.dispose()); await client.refresh();
  for (status of [201, 200]) await reportCommunityPost(client, '92', 'SPAM', '', new AbortController().signal);
  const requests = calls.filter(call => call.url.endsWith('/reports'));
  assert.equal(requests.length, 2);
  for (const { init } of requests) { assert.equal(init.credentials, 'include'); assert.equal(new Headers(init.headers).get('X-CSRF-TOKEN'), 'report-csrf'); }
  const projected = await readCommunityPost('https://community.example.test', '92', false, new AbortController().signal, client);
  assert.deepEqual(projected, post); assert.ok(!JSON.stringify(client.getSnapshot()).includes('신고 원문'));
});

// 실제 ReportScreen·useQuery·useAction과 API 파서를 실행하고 HTTP 경계만 제어합니다.
function screen(options = {}) {
  const ts = createRequire(import.meta.url)('typescript');
  const source = ts.createSourceFile('CommunityScreens.tsx', readFileSync(new URL('../src/CommunityScreens.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ['useAction', 'useQuery', 'requestError', 'ReportScreen'];
  const code = names.map(name => source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(source)).join('\n');
  const cells = [], effects = [], calls = []; let cursor = 0, dirty = true, mounted = true, tree, ignored = 0, back = 0;
  let state = { status: 'authenticated', member: { id: '13' }, generation: 1 };
  const route = { screen: 'report', postId: options.postId ?? '92' }, baseRoute = { screen: 'post', postId: options.basePostId ?? '92' };
  const request = async (path, init = {}) => {
    calls.push({ path, init, member: state.member?.id });
    if (path.endsWith('/reports')) return options.report ? options.report(path, init) : { id: '70', reported: true };
    const id = /\/posts\/([^?]+)/.exec(path)?.[1];
    assert.ok(!path.includes('reveal=true'), '대상 확인에서 스포일러를 해제했습니다.');
    return options.target ? options.target(id, state.member?.id) : { ...post, ...options.post, id };
  };
  let client = { getSnapshot: () => state, request };
  const effect = (run, dependencies) => {
    const index = cursor++, previous = cells[index];
    if (!previous || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))) {
      const cell = { dependencies, cleanup: previous?.cleanup }; cells[index] = cell; effects.push(() => { cell.cleanup?.(); cell.cleanup = run(); });
    }
  };
  const jsx = (type, props) => ({ type, props });
  const sandbox = { exports: {}, require: () => ({ jsx, jsxs: jsx }), AbortController, Error, TypeError,
    useState: initial => { const index = cursor++; cells[index] ??= { value: initial }; return [cells[index].value, next => {
      if (!mounted) { ignored++; return; }
      const value = typeof next === 'function' ? next(cells[index].value) : next;
      if (!Object.is(value, cells[index].value)) { cells[index].value = value; dirty = true; }
    }]; },
    useRef: initial => { const index = cursor++; return cells[index] ??= { current: initial }; }, useEffect: effect, useLayoutEffect: effect,
    useMemberAuth: () => ({ state, client }),
    useConnection: () => ({ state, client, apiUrl: 'https://community.example.test', reader: state.status === 'authenticated' ? client : undefined,
      key: state.member?.id + ':' + state.generation }),
    useApp: () => ({ route, baseRoute, back() { back++; unmount(); } }),
    reasons: [['SPAM', '광고·도배'], ['ABUSE', '욕설·비방'], ['INAPPROPRIATE', '부적절한 내용'], ['SPOILER', '스포일러 미표시'], ['OTHER', '기타']],
    normalizeCommunityText, readCommunityPost, reportCommunityPost, MemberRequestError, styles: {}, s: {},
  };
  for (const type of ['View', 'Text', 'TextInput', 'ScrollView', 'Pressable', 'Action', 'QueryStatus', 'LoginRequired']) sandbox[type] = type;
  runInNewContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, sandbox);
  function render() { for (let i = 0; i < 20 && mounted && dirty; i++) { dirty = false; cursor = 0; tree = sandbox.exports.ReportScreen(); effects.splice(0).forEach(run => run()); } }
  function nodes(node = tree) { return node && typeof node === 'object' && node.props ? [node, ...[node.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(child => nodes(child))] : []; }
  function unmount() { if (!mounted) return; mounted = false; for (const cell of cells) cell.cleanup?.(); tree = null; }
  const find = label => nodes().find(node => node.props.label === label || node.props.accessibilityLabel === label);
  async function flush() { for (let i = 0; i < 6; i++) { render(); await new Promise(resolve => setImmediate(resolve)); } render(); }
  return { calls, find, nodes, flush, unmount, get back() { return back; }, get ignored() { return ignored; },
    text: () => nodes().filter(node => node.type === 'Text').map(node => [node.props.children].flat(Infinity).join('')).join(' '),
    async select() { nodes().find(node => node.props.accessibilityRole === 'radio').props.onPress(); await flush(); },
    async detail(value) { find('신고 추가 내용').props.onChangeText(value); await flush(); },
    async press(label) { const node = find(label); assert.ok(node); assert.ok(!node.props.disabled); node.props.onPress(); await flush(); },
    async target(id) { route.postId = id; dirty = true; await flush(); },
    async member(id) { state = { status: id ? 'authenticated' : 'anonymous', member: id ? { id } : null, generation: state.generation + 1 };
      client = { getSnapshot: () => state, request }; dirty = true; await flush(); },
  };
}

test('현재 경로의 신고 대상을 확인하고 스포일러를 해제하거나 타인의 신고 원문을 표시하지 않습니다.', async t => {
  const ui = screen({ basePostId: '91', post: { locked: true, hasSpoiler: true, title: null, body: null, reportDetail: '보이면 안 되는 신고 원문' } });
  t.after(ui.unmount); await ui.flush();
  assert.ok(ui.text().includes('게시글 92')); assert.ok(ui.text().includes('작성자 작성자')); assert.ok(ui.text().includes('스포일러로 가려진 게시글'));
  assert.ok(ui.text().includes('다른 회원에게 공개되지 않습니다')); assert.ok(!ui.text().includes('보이면 안 되는'));
  await ui.select(); await ui.press('신고하기');
  assert.equal(ui.calls.filter(call => call.path.endsWith('/reports'))[0].path, '/api/members/community/posts/92/reports');
  assert.ok(ui.text().includes('신고 접수를 확인했습니다')); assert.equal(ui.find('신고 추가 내용'), undefined);
  await ui.press('이전 화면으로'); assert.equal(ui.back, 1); assert.equal(ui.ignored, 0);
});

test('이모지 500자는 허용하고 초과 입력은 남기며 실패 후 사유·상세를 보존해 재시도합니다.', async t => {
  let fail = true; const ui = screen({ report: async () => { if (fail) throw new TypeError('네트워크 실패'); return { id: '70', reported: true }; } });
  t.after(ui.unmount); await ui.flush(); await ui.select(); assert.equal(ui.find('신고 추가 내용').props.maxLength, undefined);
  await ui.detail('🙂'.repeat(501)); assert.ok(ui.text().includes('501 / 500')); assert.equal(ui.find('신고하기').props.disabled, true);
  ui.find('신고하기').props.onPress(); await ui.flush(); assert.equal(ui.calls.filter(call => call.path.endsWith('/reports')).length, 0);
  const detail = '\u0085 ' + '🙂'.repeat(500) + '\uFEFF'; await ui.detail(detail); await ui.press('신고하기');
  assert.equal(ui.find('신고 추가 내용').props.value, detail); assert.ok(ui.text().includes('서버에 연결하지 못했습니다'));
  assert.equal(ui.nodes().find(node => node.props.accessibilityRole === 'radio').props.accessibilityState.checked, true);
  fail = false; await ui.press('신고하기'); assert.ok(ui.text().includes('신고 접수를 확인했습니다'));
  assert.equal(JSON.parse(ui.calls.filter(call => call.path.endsWith('/reports')).at(-1).init.body).detail, '🙂'.repeat(500));
});

test('중복 제출과 완료 뒤 이전 이벤트를 막고 대상·회원 변경 뒤 늦은 성공을 반영하지 않습니다.', async t => {
  for (const change of ['target', 'member', 'none']) {
    const pending = gate(); const ui = screen({ report: () => pending.promise }); t.after(ui.unmount);
    await ui.flush(); await ui.select(); await ui.detail('비공개 상세');
    const press = ui.find('신고하기').props.onPress; press(); press(); await ui.flush();
    assert.equal(ui.calls.filter(call => call.path.endsWith('/reports')).length, 1); assert.ok(ui.find('신고 접수 중…'));
    if (change === 'target') await ui.target('93');
    if (change === 'member') await ui.member('14');
    pending.resolve({ id: '70', reported: true }); await ui.flush();
    press(); await ui.flush(); assert.equal(ui.calls.filter(call => call.path.endsWith('/reports')).length, 1);
    if (change !== 'none') { assert.equal(ui.find('신고 추가 내용').props.value, ''); assert.ok(!ui.text().includes('신고 접수를 확인했습니다')); }
    else assert.ok(ui.text().includes('신고 접수를 확인했습니다'));
    assert.equal(ui.back, 0); assert.equal(ui.ignored, 0);
  }
});

test('본인 글·이미 신고한 글·미인증 화면은 신고 입력을 제공하지 않습니다.', async t => {
  for (const value of [{ mine: true }, { reported: true }]) {
    const ui = screen({ post: value }); t.after(ui.unmount); await ui.flush();
    assert.equal(ui.find('신고 추가 내용'), undefined); assert.equal(ui.find('신고하기'), undefined); assert.ok(ui.find('이전 화면으로'));
  }
  const ui = screen(); t.after(ui.unmount); await ui.flush(); await ui.select(); await ui.detail('이전 회원의 입력'); await ui.member(null);
  assert.equal(ui.find('신고 추가 내용'), undefined); assert.ok(!ui.text().includes('이전 회원의 입력'));
});
