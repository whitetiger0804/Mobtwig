import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchWorkWorld, isOpenWorldEntry, parseWorkWorld, setWorldRange } from '../src/workWorld.ts';

const fixture = () => ({
  work: { id: 'novel-world', title: '세계관 검증 작품', kind: 'novel', imageUrl: null },
  scope: { mode: 'automatic', chapterId: '11', chapterNumber: 1, readChapterNumber: 1 },
  chapters: [{ id: '11', number: 1, title: '첫 만남' }, { id: '12', number: 2, title: '비밀' }],
  entries: [{ id: '21', type: 'CHARACTER', revealChapterNumber: 1, name: '첫 인물', subtype: null, tagline: null, summary: '소개', body: '인물의 설명입니다.' },
    { id: '22', type: 'CONCEPT', revealChapterNumber: 2 }], relations: [],
});

test('표지 없는 작품과 잠긴 항목은 빈 표지·가짜 이름을 만들지 않고 읽습니다.', () => {
  const result = parseWorkWorld(fixture());
  assert.equal(result.work.imageUrl, null);
  assert.equal(isOpenWorldEntry(result.entries[0]), true);
  assert.equal(isOpenWorldEntry(result.entries[1]), false);
  assert.deepEqual(Object.keys(result.entries[1]), ['id', 'type', 'revealChapterNumber']);
});

test('공개 범위를 넘는 이름과 잠긴 항목에 포함된 본문은 거부합니다.', () => {
  const leakedName = fixture(); leakedName.entries[0].revealChapterNumber = 2;
  assert.throws(() => parseWorkWorld(leakedName), /형식/);
  const leakedBody = fixture(); leakedBody.entries[1].body = '아직 공개되지 않은 비밀';
  assert.throws(() => parseWorkWorld(leakedBody), /형식/);
});

test('잠긴 항목을 연결하거나 아직 공개되지 않은 관계는 표시하지 않습니다.', () => {
  const result = fixture();
  result.relations = [{ id: '31', fromEntryId: '21', toEntryId: '22', label: '정체', revealChapterNumber: 1 }];
  assert.throws(() => parseWorkWorld(result), /형식/);
  result.relations[0].toEntryId = '21'; result.relations[0].revealChapterNumber = 2;
  assert.throws(() => parseWorkWorld(result), /형식/);
});

test('개인 조회는 회원 API와 취소 신호를 사용하고 오류를 공개 응답으로 대체하지 않습니다.', async () => {
  const calls = [], controller = new AbortController();
  const client = { request: async (...args) => { calls.push(args); return fixture(); } };
  assert.equal((await fetchWorkWorld('https://api.example.test', client, 'novel-world', true, controller.signal)).scope.chapterNumber, 1);
  assert.deepEqual(calls, [['/api/members/works/novel-world/wiki', { signal: controller.signal }]]);
  client.request = async () => { throw new Error('인증 오류'); };
  await assert.rejects(fetchWorkWorld('https://api.example.test', client, 'novel-world', true, controller.signal), /인증 오류/);
});

test('수동 공개 범위와 자동 복귀는 독서 기록 API에 쓰지 않습니다.', async () => {
  const calls = [], client = { request: async (...args) => {
    calls.push(args); const value = fixture();
    if (args[1].method === 'PUT') value.scope = { ...value.scope, mode: 'manual', chapterId: '12', chapterNumber: 2 };
    return value;
  } };
  await setWorldRange(client, 'novel-world', '12');
  await setWorldRange(client, 'novel-world', null);
  assert.deepEqual(calls, [
    ['/api/members/works/novel-world/wiki/range', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"chapterId":"12"}' }],
    ['/api/members/works/novel-world/wiki/range', { method: 'DELETE' }],
  ]);
});

test('공개 범위의 회차 식별자·번호·독서 범위와 공개 회차 목록이 맞지 않으면 거부합니다.', () => {
  for (const patch of [{ chapterId: null }, { chapterNumber: 2 }, { readChapterNumber: 2 }, { readChapterNumber: 99 },
    { mode: 'manual', chapterId: '99', chapterNumber: 99 }, { mode: ['automatic'] }]) {
    assert.throws(() => parseWorkWorld({ ...fixture(), scope: { ...fixture().scope, ...patch } }), /형식/);
  }
  const duplicate = fixture(); duplicate.chapters.push({ ...duplicate.chapters[0] });
  assert.throws(() => parseWorkWorld(duplicate), /형식/);
  const unknownChapter = fixture(); unknownChapter.entries[1].revealChapterNumber = 99;
  assert.throws(() => parseWorkWorld(unknownChapter), /형식/);
  assert.throws(() => parseWorkWorld(fixture(), 'another-work'), /형식/);
  const emptyManual = fixture(); emptyManual.scope = { mode: 'manual', chapterId: null, chapterNumber: 0, readChapterNumber: 1 };
  emptyManual.entries = emptyManual.entries.map(({ id, type, revealChapterNumber }) => ({ id, type, revealChapterNumber }));
  assert.equal(parseWorkWorld(emptyManual).scope.chapterNumber, 0);
});

test('검증한 필드만 복사하여 추가 비밀 필드와 응답 원본의 이후 변경을 화면에 넘기지 않습니다.', () => {
  const value = fixture(); value.secret = '비밀'; value.entries[0].privateNote = '비공개 메모';
  const result = parseWorkWorld(value);
  value.entries[0].name = '덮어쓴 이름'; value.scope.chapterNumber = 99;
  assert.equal(result.entries[0].name, '첫 인물'); assert.equal(result.scope.chapterNumber, 1);
  assert.equal(result.secret, undefined); assert.equal(result.entries[0].privateNote, undefined);
});

test('타작품·요청과 다른 저장 범위와 취소 뒤 도착한 응답을 사용하지 않습니다.', async () => {
  const controller = new AbortController();
  const client = { request: async () => ({ ...fixture(), work: { ...fixture().work, id: 'another-work' } }) };
  await assert.rejects(fetchWorkWorld('https://api.example.test', client, 'novel-world', true, controller.signal), /형식/);
  client.request = async () => fixture();
  await assert.rejects(setWorldRange(client, 'novel-world', '12'), /형식/);
  client.request = async (_path, init) => { assert.equal(init.signal, controller.signal); controller.abort(); return fixture(); };
  await assert.rejects(setWorldRange(client, 'novel-world', null, controller.signal), { name: 'AbortError' });
});

test('비회원 조회는 쿠키 없이 공개 0화만 받고 회원 범위 응답을 비회원 자료로 표시하지 않습니다.', async t => {
  let value = fixture();
  t.mock.method(globalThis, 'fetch', async (_url, init) => { assert.equal(init.credentials, 'omit'); return Response.json(value); });
  const signal = new AbortController().signal;
  await assert.rejects(fetchWorkWorld('https://api.example.test', {}, 'novel-world', false, signal), /형식/);
  value.scope = { mode: 'automatic', chapterId: null, chapterNumber: 0, readChapterNumber: 0 };
  value.entries = value.entries.map(({ id, type, revealChapterNumber }) => ({ id, type, revealChapterNumber }));
  assert.equal((await fetchWorkWorld('https://api.example.test', {}, 'novel-world', false, signal)).scope.chapterNumber, 0);
});
