import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { worldScreen, world, gate } from './helpers/worldScreens.mjs';

test('유형과 검색을 함께 적용하고 잠긴 이름·본문을 결과나 상세에 표시하지 않습니다.', async t => {
  const value = world();
  value.chapters.push({ id: '13', number: 3, title: '공개된 세 번째 회차' });
  value.entries.push({ ...value.entries[0], id: '22', type: 'ITEM', name: '빛의 검', summary: '빛나는 사물', body: '검의 설명' },
    { id: '23', type: 'ITEM', revealChapterNumber: 3 });
  const ui = worldScreen({ read: async () => value }); t.after(ui.unmount); await ui.flush();
  await ui.press('설정집 사물'); assert.ok(ui.text().includes('빛의 검')); assert.ok(!ui.text().includes('공개된 이름'));
  const search = ui.find('세계관 용어 검색'); search.props.onChangeText('빛'); await ui.flush();
  assert.ok(ui.text().includes('빛의 검')); assert.ok(!ui.text().includes('3화에서 공개'));
  await ui.selectEntry(); assert.ok(ui.text().includes('검의 설명'));
  await ui.press('세계관 설명 닫기'); search.props.onChangeText('숨겨진 정체'); await ui.flush();
  assert.ok(!ui.text().includes('빛의 검')); assert.ok(!ui.text().includes('검의 설명'));
});

test('요약·용어 전환은 작품과 본문 문맥을 유지하고 스택의 현재 설정집만 교체합니다.', async t => {
  const ui = worldScreen({ route: { chapterId: '11', kind: 'novel', autoContinue: true } }); t.after(ui.unmount); await ui.flush();
  const summary = ui.nodes().find(node => node.props.accessibilityRole === 'tab' && node.props.children.props.children === '요약');
  summary.props.onPress(); await ui.flush();
  assert.deepEqual(JSON.parse(JSON.stringify(ui.navigation[0])), {
    route: { chapterId: '11', kind: 'novel', autoContinue: true, workId: 'novel-world', screen: 'world' }, reset: false, replace: true,
  });
  await ui.press('본문으로 돌아가기'); assert.equal(ui.navigation.at(-1).back, true);
});

function readerWorld(options = {}) {
  const ts = createRequire(import.meta.url)('typescript');
  const source = ts.createSourceFile('ReadingScreens.tsx', readFileSync(new URL('../src/ReadingScreens.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const reader = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TextReader');
  const code = ['leave', 'openWorld'].map(name => reader.body.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(source)).join('\n')
    + '\nexport { openWorld };';
  const position = { chapterId: '11', offset: 320, unit: 'utf16', contentVersion: 1, contentHash: 'a'.repeat(64) };
  const navigation = []; let saves = 0;
  const sandbox = { exports: {}, paged: false, flushPages() {}, data: { kind: 'novel', chapter: { id: '11' } }, workId: 'novel-world', currentPosition: () => position,
    restorationComplete: true, selectedPart: null, recordEntry: options.record ?? false, readingStarted: { current: !options.record },
    leaving: { current: false }, worldOwner: { current: {} }, client: { getSnapshot: () => ({ generation: 1 }) }, auth: { generation: 1 },
    storage: { enabled: true, canAutoSave: true, wait: () => undefined, current: () => ({ revision: '2', position: { ...position, offset: 400 } }) }, clearGesture() {},
    saveVisible: () => { saves++; return options.save ?? Promise.resolve(true); },
    app: { baseRoute: { screen: 'reader', workId: 'novel-world', chapterId: '11', kind: 'novel', autoContinue: true,
      resumePosition: { ...position, offset: 0 }, resumeRevision: '1' },
    navigate(route, reset, replace) { navigation.push({ route, reset, replace }); } },
  };
  runInNewContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, sandbox);
  return { navigation, position, get saves() { return saves; }, open: sandbox.exports.openWorld,
    leave() { sandbox.worldOwner.current = null; }, async flush() { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); } };
}

test('현재 위치 저장을 기다린 뒤 최신 위치·revision을 본문 경로에 보존하고 설정집을 엽니다.', async () => {
  const saved = gate(); const ui = readerWorld({ save: saved.promise }); ui.open(); ui.open();
  assert.equal(ui.saves, 1); assert.equal(ui.navigation.length, 0);
  saved.resolve(true); await ui.flush();
  assert.equal(ui.navigation[0].replace, true); assert.equal(ui.navigation[0].route.resumePosition.offset, 400);
  assert.equal(ui.navigation[0].route.resumeRevision, '2'); assert.equal(ui.navigation[0].route.autoContinue, true);
  assert.equal(ui.navigation[1].route.screen, 'world'); assert.equal(ui.navigation[1].route.workId, 'novel-world');
});

test('저장 실패·이탈 후 완료는 설정집으로 이동하지 않고 미독서 책갈피 진입 문맥은 유지합니다.', async () => {
  for (const left of [false, true]) {
    const saved = gate(); const ui = readerWorld({ save: saved.promise }); ui.open(); if (left) ui.leave();
    saved.resolve(left); await ui.flush(); assert.equal(ui.navigation.length, 0);
  }
  const record = readerWorld({ record: true }); record.open(); await record.flush();
  assert.equal(record.saves, 0); assert.equal(record.navigation.length, 1); assert.equal(record.navigation[0].route.screen, 'world');
});
