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
  const calls = [], client = { request: async (...args) => { calls.push(args); return fixture(); } };
  await setWorldRange(client, 'novel-world', '12');
  await setWorldRange(client, 'novel-world', null);
  assert.deepEqual(calls, [
    ['/api/members/works/novel-world/wiki/range', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"chapterId":"12"}' }],
    ['/api/members/works/novel-world/wiki/range', { method: 'DELETE' }],
  ]);
});
