import assert from 'node:assert/strict';
import { test } from 'node:test';
import { worldScreen, world } from './helpers/worldScreens.mjs';

function populated() {
  const data = world();
  data.entries = Array.from({ length: 12 }, (_, index) => ({ ...data.entries[0], id: String(21 + index), name: `공개 인물 ${index}` }));
  data.relations = [{ id: '41', fromEntryId: '21', toEntryId: '22', label: '서로를 돕는 오래된 친구', revealChapterNumber: 2 }];
  return data;
}
const viewport = ui => ui.find('세계관 관계도');
const offset = ui => Array.from(viewport(ui).props.children.props.style.transform, value => Object.values(value)[0]);
const gesture = (dx, dy, numberActiveTouches = 1) => ({ dx, dy, numberActiveTouches });
const scrollable = ui => ui.nodes().find(node => node.type === 'ScrollView').props.scrollEnabled !== false;

test('기본 모드는 화면 스크롤을 허용하고 공개 노드·연결 설명을 표시합니다.', async t => {
  const ui = worldScreen({ graph: true, terms: false, read: async () => populated() }); t.after(ui.unmount); await ui.flush();
  assert.equal(scrollable(ui), true);
  assert.equal(viewport(ui).props.onMoveShouldSetPanResponder(null, gesture(40, 50)), false);
  assert.ok(ui.text().includes('공개 인물 0 · 서로를 돕는 오래된 친구 · 공개 인물 1'));
  const node = ui.nodes().find(node => node.type === 'Pressable' && node.props.children?.props?.children === '공개 인물 0');
  assert.equal(node.props.disabled, false); node.props.onPress(); await ui.flush();
  assert.ok(ui.text().includes('두 회차까지 읽은 회원의 비밀 본문'));
});

test('이동 모드만 한 손가락 드래그를 받고 연속 이동을 제한하며 노드 열기를 막습니다.', async t => {
  const ui = worldScreen({ graph: true, terms: false, read: async () => populated() }); t.after(ui.unmount); await ui.flush();
  await ui.press('관계도 이동'); assert.equal(scrollable(ui), true);
  let handlers = viewport(ui).props;
  assert.equal(handlers.onMoveShouldSetPanResponder(null, gesture(3, 3)), false);
  assert.equal(handlers.onMoveShouldSetPanResponder(null, gesture(40, 50, 2)), false);
  assert.equal(handlers.onMoveShouldSetPanResponder(null, gesture(40, 50)), true);
  handlers.onPanResponderGrant(); handlers.onPanResponderMove(null, gesture(-100, -80)); await ui.flush();
  assert.equal(handlers.onPanResponderTerminationRequest(), false);
  assert.equal(handlers.onShouldBlockNativeResponder(), true);
  assert.deepEqual(offset(ui), [-100, -80]);
  handlers.onPanResponderMove(null, gesture(-1000, -1000)); await ui.flush();
  assert.deepEqual(offset(ui), [-220, -188]);
  const node = ui.nodes().find(node => node.type === 'Pressable' && node.props.children?.props?.children === '공개 인물 0');
  assert.equal(node.props.disabled, true); node.props.onPress(); await ui.flush();
  assert.ok(!ui.text().includes('두 회차까지 읽은 회원의 비밀 본문'));
  handlers.onPanResponderTerminate(); handlers.onPanResponderMove(null, gesture(30, 30)); await ui.flush();
  assert.equal(scrollable(ui), true);
  assert.equal(handlers.onPanResponderTerminationRequest(), true);
  assert.deepEqual(offset(ui), [-220, -188]);
  await ui.press('관계도 이동'); assert.equal(scrollable(ui), true);
  assert.equal(viewport(ui).props.onMoveShouldSetPanResponder(null, gesture(40, 50)), false);
});

test('방향·초기 위치 버튼과 크기 변경은 지도 경계를 유지합니다.', async t => {
  const ui = worldScreen({ graph: true, terms: false, read: async () => populated() }); t.after(ui.unmount); await ui.flush();
  await ui.press('관계도 이동'); await ui.press('관계도 오른쪽 보기'); await ui.press('관계도 아래쪽 보기');
  assert.deepEqual(offset(ui), [-120, -120]);
  viewport(ui).props.onLayout({ nativeEvent: { layout: { width: 600 } } }); await ui.flush();
  assert.deepEqual(offset(ui), [0, -120]); assert.equal(ui.find('관계도 오른쪽 보기').props.disabled, true);
  await ui.press('관계도 처음 위치'); assert.deepEqual(offset(ui), [0, 0]);
});

test('범위 축소·회원 전환은 이름·관계·이동 상태를 지우고 옛 드래그를 무시합니다.', async t => {
  let value = populated();
  const ui = worldScreen({ graph: true, terms: false, read: async () => value }); t.after(ui.unmount); await ui.flush();
  await ui.press('관계도 이동'); const old = viewport(ui).props;
  old.onPanResponderGrant(); old.onPanResponderMove(null, gesture(-100, -80)); await ui.flush();
  value = world(1); ui.change({ member: '14' }); await ui.flush();
  assert.ok(!ui.text().includes('공개 인물')); assert.ok(!ui.text().includes('서로를 돕는 오래된 친구'));
  assert.ok(ui.text().includes('2화 공개')); assert.equal(scrollable(ui), true); assert.deepEqual(offset(ui), [0, 0]);
  old.onPanResponderMove(null, gesture(-200, -100)); await ui.flush(); assert.deepEqual(offset(ui), [0, 0]);
  await ui.press('관계도 이동'); const next = viewport(ui).props; next.onPanResponderGrant();
  old.onPanResponderRelease(); old.onPanResponderTerminate(); next.onPanResponderMove(null, gesture(-50, 0)); await ui.flush();
  assert.deepEqual(offset(ui), [-50, 0]);
  await ui.press('본문으로 돌아가기'); assert.equal(ui.navigation.at(-1).back, true);
});
