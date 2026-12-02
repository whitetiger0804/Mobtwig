import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { isOpenWorldEntry } from '../../src/workWorld.ts';

export function world(limit = 2, id = 'novel-world') {
  return { work: { id, title: id, kind: 'novel', imageUrl: null },
    scope: { mode: 'automatic', chapterId: limit ? String(10 + limit) : null, chapterNumber: limit, readChapterNumber: limit },
    chapters: [{ id: '11', number: 1, title: '시작' }, { id: '12', number: 2, title: '전개' }],
    entries: [{ id: '21', type: 'CHARACTER', revealChapterNumber: 2, ...(limit === 2
      ? { name: '공개된 이름', subtype: null, tagline: null, summary: '공개 요약', body: '두 회차까지 읽은 회원의 비밀 본문' } : {}) }], relations: [] };
}
export const gate = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

// 실제 두 화면 함수를 렌더하고 layout/passive effect 실행을 분리해, effect 전 프레임과 늦은 응답을 검사합니다.
export function worldScreen(options = {}) {
  const ts = createRequire(import.meta.url)('typescript');
  const source = ts.createSourceFile('WorldScreens.tsx', options.source ?? readFileSync(new URL('../../src/WorldScreens.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ['WorldPage', 'WorldRange', ...(options.graph ? ['WorldGraph', 'graphOffset'] : [])];
  const code = names.map(name => source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(source)).join('\n')
    + `\nexport { ${names.join(', ')} };`;
  const root = { cells: [], effects: [], layouts: [], mounted: true, dirty: true }, range = { cells: [], effects: [], layouts: [], mounted: false, dirty: true };
  const graph = { cells: [], effects: [], layouts: [], mounted: false, dirty: false };
  let active, tree, rangeProps = null, graphProps = null, ignored = 0;
  let auth = { status: 'authenticated', generation: 1, member: { id: '13' } }, client = { getSnapshot: () => auth };
  let apiUrl = 'https://api.example.test', workId = 'novel-world';
  const calls = [], navigation = [];
  const jsx = (type, props) => ({ type, props });
  const memo = (create, dependencies) => { const index = active.cursor++, old = active.cells[index];
    if (!old || dependencies.some((value, i) => !Object.is(value, old.dependencies[i]))) active.cells[index] = { dependencies, value: create() };
    return active.cells[index].value;
  };
  const effect = (queue, run, dependencies) => { const index = active.cursor++, frame = active, old = frame.cells[index];
    if (!old || dependencies.some((value, i) => !Object.is(value, old.dependencies[i]))) {
      const cell = { dependencies, cleanup: old?.cleanup }; frame.cells[index] = cell;
      frame[queue].push(() => { cell.cleanup?.(); cell.cleanup = run(); });
    }
  };
  const sandbox = { exports: {}, require: () => ({ jsx, jsxs: jsx }), AbortController, Error, TypeError,
    useState: initial => { const index = active.cursor++, frame = active; frame.cells[index] ??= { value: initial };
      return [frame.cells[index].value, next => {
        if (!frame.mounted) { ignored++; return; }
        const value = typeof next === 'function' ? next(frame.cells[index].value) : next;
        if (!Object.is(value, frame.cells[index].value)) { frame.cells[index].value = value; frame.dirty = true; }
      }]; },
    useRef: initial => { const index = active.cursor++; return active.cells[index] ??= { current: initial }; }, useMemo: memo,
    useEffect: (run, dependencies) => effect('effects', run, dependencies), useLayoutEffect: (run, dependencies) => effect('layouts', run, dependencies),
    useMemberAuth: () => ({ client, state: auth }), useApiUrl: () => apiUrl,
    useApp: () => ({ baseRoute: { ...options.route, workId }, back() { navigation.push({ back: true }); },
      navigate(route, reset, replace) { navigation.push({ route, reset, replace }); } }),
    fetchWorkWorld: async (_url, _client, id, authenticated, signal) => { calls.push({ method: 'GET', id, signal });
      return options.read ? options.read(id, auth.member?.id, signal) : world(authenticated ? 2 : 0, id); },
    setWorldRange: async (_client, id, chapterId, signal) => { calls.push({ method: 'SAVE', id, chapterId, signal });
      if (options.save) return options.save(id, chapterId, signal);
      return { ...world(chapterId === '12' ? 2 : 1, id), scope: { mode: chapterId === null ? 'automatic' : 'manual', chapterId: chapterId ?? '11', chapterNumber: chapterId === '12' ? 2 : 1, readChapterNumber: 1 } };
    },
    PanResponder: { create: handlers => ({ panHandlers: handlers }) },
    isOpenWorldEntry, entryTypes: { CHARACTER: { color: 'green', label: '인물' }, WORLD: { color: 'blue', label: '세계관' },
      ITEM: { color: 'brown', label: '사물' }, CONCEPT: { color: 'grey', label: '고유 설정' } }, styles: {}, colors: {}, s: {}, StyleSheet: { absoluteFill: {} },
  };
  for (const name of ['View', 'Text', 'Modal', 'Pressable', 'ScrollView', 'Icon', 'IconButton', 'Action', 'ActivityIndicator', 'ModalPanel', 'TextInput', 'Image', 'EmptyState', 'WorldGraph', 'Svg', 'SvgText', 'Line', 'Path']) sandbox[name] = name;
  runInNewContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, sandbox);
  function disposeFrame(frame) { if (!frame.mounted) return; frame.mounted = false; for (const cell of frame.cells) cell.cleanup?.(); frame.effects = []; frame.layouts = []; }
  function expand(node) {
    if (!node || typeof node !== 'object' || !node.props) return node;
    if (options.graph && node.type === sandbox.exports.WorldGraph) {
      graphProps = node.props;
      if (!graph.mounted) { graph.cells = []; graph.effects = []; graph.layouts = []; graph.mounted = true; }
      graph.cursor = 0; graph.dirty = false; active = graph;
      return sandbox.exports.WorldGraph(node.props);
    }
    if (node.type === sandbox.exports.WorldRange) {
      rangeProps = node.props;
      if (!range.mounted) { range.cells = []; range.effects = []; range.layouts = []; range.mounted = true; }
      range.cursor = 0; range.dirty = false; active = range;
      return sandbox.exports.WorldRange(node.props);
    }
    return { ...node, props: { ...node.props, children: Array.isArray(node.props.children) ? node.props.children.map(expand) : expand(node.props.children) } };
  }
  function render() {
    if (!root.mounted) return;
    root.cursor = 0; root.dirty = false; active = root;
    const parent = sandbox.exports.WorldPage({ terms: options.terms ?? true }); rangeProps = null; graphProps = null; tree = expand(parent);
    if (!rangeProps && range.mounted) disposeFrame(range);
    if (!graphProps && graph.mounted) disposeFrame(graph);
  }
  function commit() { for (const frame of [root, range, graph]) if (frame.mounted) frame.layouts.splice(0).forEach(run => run());
    for (const frame of [root, range, graph]) if (frame.mounted) frame.effects.splice(0).forEach(run => run()); }
  function nodes(node = tree) {
    if (!node || typeof node !== 'object' || !node.props || node.type === 'Modal' && node.props.visible === false) return [];
    return [node, ...[node.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(child => nodes(child))];
  }
  async function flush() { for (let i = 0; i < 8; i++) { if (root.dirty || range.dirty || graph.dirty || !tree) render(); commit(); await new Promise(resolve => setImmediate(resolve)); } }
  const text = () => nodes().filter(node => node.type === 'Text').map(node => [node.props.children].flat(Infinity).join('')).join(' ');
  const find = label => nodes().find(node => node.props.label === label || node.props.accessibilityLabel === label);
  return { calls, navigation, nodes, text, find, flush, get rangeProps() { return rangeProps; }, get ignored() { return ignored; },
    async press(label) { const node = find(label); assert.ok(node, label); assert.ok(!node.props.disabled); node.props.onPress(); await flush(); },
    async selectEntry() { const entry = nodes().find(node => node.type === 'Pressable' && node.props.children?.[0]?.type === 'View');
      assert.ok(entry); entry.props.onPress(); await flush(); },
    async chapter(id) { const radio = nodes().find(node => node.props.accessibilityRole === 'radio' && node.key === id);
      const candidate = radio ?? nodes().filter(node => node.props.accessibilityRole === 'radio' && Array.isArray(node.props.children)
        && node.props.children[0]?.type === 'Text')[id === null ? 0 : id === '11' ? 1 : 2];
      assert.ok(candidate); candidate.props.onPress(); await flush(); },
    change({ work, member, server, status } = {}, effects = true) {
      if (work) workId = work;
      if (server) apiUrl = server;
      if (member || status) { auth = { ...auth, status: status ?? 'authenticated', member: { id: member ?? '13' }, generation: auth.generation + 1 }; client = { getSnapshot: () => auth }; }
      root.dirty = true; render(); if (effects) commit();
    },
    unmount() { disposeFrame(graph); disposeFrame(range); disposeFrame(root); tree = null; rangeProps = null; },
  };
}
