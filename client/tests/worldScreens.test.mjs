import assert from 'node:assert/strict';
import { test } from 'node:test';
import { worldScreen, world, gate } from './helpers/worldScreens.mjs';

test('작품·서버·회원 변경 렌더는 effect 전에 이전 항목·선택 모달을 표시하지 않습니다.', async t => {
  for (const change of [{ work: 'another-work' }, { member: '14' }, { server: 'https://another.example.test' }, { status: 'anonymous' }]) {
    const ui = worldScreen(); t.after(ui.unmount); await ui.flush(); await ui.selectEntry();
    assert.ok(ui.text().includes('비밀 본문'));
    ui.change(change, false);
    assert.ok(!ui.text().includes('비밀 본문')); assert.ok(!ui.text().includes('공개된 이름'));
    await ui.flush(); assert.ok(!ui.text().includes('비밀 본문'));
  }
});

test('작품 변경 뒤 도착한 옛 조회와 저장 콜백은 새 작품의 항목을 덮지 않습니다.', async t => {
  const first = gate(); let count = 0;
  const ui = worldScreen({ read: id => ++count === 1 ? first.promise : Promise.resolve(world(2, id)) }); t.after(ui.unmount);
  await ui.flush(); ui.change({ work: 'another-work' }); await ui.flush();
  first.resolve(world(2, 'novel-world')); await ui.flush();
  assert.ok(ui.text().includes('another-work')); assert.ok(!ui.text().includes('novel-world'));
  await ui.press('세계관 공개 범위 변경'); const oldSaved = ui.rangeProps.onSaved;
  ui.change({ work: 'third-work' }); await ui.flush(); oldSaved(world(2, 'another-work')); await ui.flush();
  assert.ok(ui.text().includes('third-work')); assert.ok(!ui.text().includes('another-work'));
});

test('범위 저장은 중복·저장 중 닫기를 막고 실패 후 같은 선택으로 다시 적용합니다.', async t => {
  const response = gate(); let retry = false;
  const ui = worldScreen({ save: () => retry ? Promise.resolve({ ...world(1), scope: { mode: 'manual', chapterId: '11', chapterNumber: 1, readChapterNumber: 2 } }) : response.promise });
  t.after(ui.unmount); await ui.flush(); await ui.selectEntry(); await ui.press('세계관 공개 범위 변경'); await ui.chapter('11');
  const apply = ui.find('적용').props.onPress; apply(); apply(); await ui.flush();
  assert.equal(ui.calls.filter(call => call.method === 'SAVE').length, 1); assert.equal(ui.find('공개 범위 닫기').props.disabled, true);
  ui.find('공개 범위 닫기').props.onPress(); await ui.flush(); assert.ok(ui.find('적용 중'));
  response.reject(new Error('범위 저장 실패')); await ui.flush(); assert.ok(ui.text().includes('범위 저장 실패'));
  retry = true; await ui.press('적용'); assert.ok(!ui.text().includes('공개된 이름')); assert.ok(!ui.text().includes('비밀 본문')); assert.equal(ui.rangeProps, null);
});

test('화면 이탈·회원 변경 후 늦은 넓은 범위 응답을 적용하지 않고 요청 취소를 전달합니다.', async t => {
  for (const leave of [true, false]) {
    const response = gate(); const ui = worldScreen({ save: () => response.promise }); t.after(ui.unmount);
    await ui.flush(); await ui.press('세계관 공개 범위 변경'); await ui.chapter('11'); await ui.press('적용');
    const request = ui.calls.find(call => call.method === 'SAVE');
    if (leave) ui.unmount(); else { ui.change({ member: '14' }); await ui.flush(); }
    assert.equal(request.signal.aborted, true);
    response.resolve(world(2)); await ui.flush();
    assert.ok(!ui.text().includes('비밀 본문')); assert.equal(ui.rangeProps, null); assert.equal(ui.ignored, 0);
  }
});

test('읽은 범위보다 넓은 공개 회차는 동의 후 적용하고 자동 복귀도 유지합니다.', async t => {
  const ui = worldScreen({ read: id => Promise.resolve(world(1, id)) }); t.after(ui.unmount);
  await ui.flush(); await ui.press('세계관 공개 범위 변경'); await ui.chapter('12');
  assert.equal(ui.find('적용').props.disabled, true);
  ui.nodes().find(node => node.props.accessibilityRole === 'checkbox').props.onPress(); await ui.flush(); await ui.press('적용');
  assert.equal(ui.calls.filter(call => call.method === 'SAVE')[0].chapterId, '12');
  await ui.press('세계관 공개 범위 변경'); await ui.chapter(null); await ui.press('적용');
  assert.equal(ui.calls.filter(call => call.method === 'SAVE').at(-1).chapterId, null);
});
