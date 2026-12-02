import type { MemberSessionClient } from './memberSession.ts';

// #region 세계관 응답
/** 설정집 항목의 서버 분류입니다. */
export type WorldEntryType = 'CHARACTER' | 'WORLD' | 'ITEM' | 'CONCEPT';
/** 이름과 본문을 내려주지 않는 잠긴 항목입니다. */
export interface LockedWorldEntry { id: string; type: WorldEntryType; revealChapterNumber: number }
/** 선택한 공개 범위에서 읽을 수 있는 항목입니다. */
export interface OpenWorldEntry extends LockedWorldEntry {
  name: string; subtype: string | null; tagline: string | null; summary: string; body: string;
}
/** 서버가 공개 범위를 적용한 작품 설정집입니다. */
export interface WorkWorld {
  work: { id: string; title: string; kind: 'book' | 'magazine' | 'novel'; imageUrl: string | null };
  scope: { mode: 'automatic' | 'manual'; chapterId: string | null; chapterNumber: number; readChapterNumber: number };
  chapters: { id: string; number: number; title: string }[];
  entries: (LockedWorldEntry | OpenWorldEntry)[];
  relations: { id: string; fromEntryId: string; toEntryId: string; label: string; revealChapterNumber: number }[];
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const id = (value: unknown): value is string => typeof value === 'string' && /^-?[1-9][0-9]{0,18}$/.test(value)
  && BigInt(value) >= -9223372036854775808n && BigInt(value) <= 9223372036854775807n;
const slug = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{1,100}$/.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const invalid = () => new Error('세계관 응답의 형식이 올바르지 않습니다.');

/** 이름이 공개된 항목을 잠긴 항목과 구분합니다.
 * @param entry - 서버가 공개 범위를 적용한 항목입니다.
 * @returns 이름·요약·본문을 표시할 수 있는지 반환합니다.
 */
export function isOpenWorldEntry(entry: LockedWorldEntry | OpenWorldEntry): entry is OpenWorldEntry { return 'name' in entry; }

/** 응답 형식과 잠금 경계를 검증하여 화면에 전달합니다.
 * @param value - 서버의 미검증 JSON입니다.
 * @param expectedWorkId - 지정한 경우 응답과 같아야 하는 요청 작품 slug입니다.
 * @returns 검증한 작품·공개 범위·항목·관계입니다.
 */
export function parseWorkWorld(value: unknown, expectedWorkId?: string): WorkWorld {
  if (!object(value) || !object(value.work) || !object(value.scope)
      || !Array.isArray(value.chapters) || !Array.isArray(value.entries) || !Array.isArray(value.relations)) throw invalid();
  const { work, scope } = value;
  if (!slug(work.id) || expectedWorkId !== undefined && work.id !== expectedWorkId || !text(work.title) || typeof work.kind !== 'string' || !['book', 'magazine', 'novel'].includes(work.kind) || !(work.imageUrl === null || typeof work.imageUrl === 'string')
      || typeof scope.mode !== 'string' || !['automatic', 'manual'].includes(scope.mode) || !(scope.chapterId === null || id(scope.chapterId))
      || !count(scope.chapterNumber) || !count(scope.readChapterNumber)) throw invalid();
  const limit = scope.chapterNumber;
  const chapters = value.chapters.map(chapter => {
    if (!object(chapter) || !id(chapter.id) || !count(chapter.number) || chapter.number === 0 || !text(chapter.title)) throw invalid();
    return { id: chapter.id, number: chapter.number, title: chapter.title };
  });
  const chapterNumbers = new Set(chapters.map(chapter => chapter.number));
  if (new Set(chapters.map(chapter => chapter.id)).size !== chapters.length || chapterNumbers.size !== chapters.length
      || ![0, ...chapterNumbers].includes(scope.readChapterNumber)
      || (scope.chapterNumber === 0 ? scope.chapterId !== null : !chapters.some(chapter => chapter.id === scope.chapterId && chapter.number === scope.chapterNumber))
      || scope.mode === 'automatic' && scope.chapterNumber !== scope.readChapterNumber) throw invalid();
  const openIds = new Set<string>();
  const entryIds = new Set<string>();
  const entries = value.entries.map(entry => {
    if (!object(entry) || !id(entry.id) || entryIds.has(entry.id) || typeof entry.type !== 'string' || !['CHARACTER', 'WORLD', 'ITEM', 'CONCEPT'].includes(entry.type)
        || !count(entry.revealChapterNumber) || !chapterNumbers.has(entry.revealChapterNumber)) throw invalid();
    entryIds.add(entry.id);
    const base = { id: entry.id, type: entry.type as WorldEntryType, revealChapterNumber: entry.revealChapterNumber };
    if ('name' in entry) {
      if (entry.revealChapterNumber > limit || !text(entry.name) || !text(entry.summary) || !text(entry.body)
          || !(entry.subtype === null || typeof entry.subtype === 'string') || !(entry.tagline === null || typeof entry.tagline === 'string')) throw invalid();
      openIds.add(entry.id);
      return { ...base, name: entry.name, subtype: entry.subtype, tagline: entry.tagline, summary: entry.summary, body: entry.body };
    } else if (Object.keys(entry).some(key => !['id', 'type', 'revealChapterNumber'].includes(key))) throw invalid();
    return base;
  });
  const relationIds = new Set<string>();
  const relations = value.relations.map(relation => {
    if (!object(relation) || !id(relation.id) || relationIds.has(relation.id) || !text(relation.fromEntryId) || !openIds.has(relation.fromEntryId)
        || !text(relation.toEntryId) || !openIds.has(relation.toEntryId) || !text(relation.label)
        || relation.fromEntryId === relation.toEntryId || !count(relation.revealChapterNumber)
        || !chapterNumbers.has(relation.revealChapterNumber) || relation.revealChapterNumber > limit) throw invalid();
    relationIds.add(relation.id);
    return { id: relation.id, fromEntryId: relation.fromEntryId, toEntryId: relation.toEntryId, label: relation.label, revealChapterNumber: relation.revealChapterNumber };
  });
  return { work: { id: work.id, title: work.title, kind: work.kind as WorkWorld['work']['kind'], imageUrl: work.imageUrl },
    scope: { mode: scope.mode as WorkWorld['scope']['mode'], chapterId: scope.chapterId, chapterNumber: scope.chapterNumber, readChapterNumber: scope.readChapterNumber },
    chapters, entries, relations };
}
// #endregion

// #region 세계관 API
/** 현재 로그인 여부에 맞는 설정집을 조회합니다.
 * @param apiUrl - 현재 선택한 서버 주소입니다.
 * @param client - 현재 회원의 세션 요청 클라이언트입니다.
 * @param workId - 작품 slug입니다.
 * @param authenticated - 현재 회원 세션 확인 결과입니다.
 * @param signal - 화면 이탈 시 조회를 취소하는 신호입니다.
 * @returns 서버가 공개 범위를 적용한 설정집입니다.
 */
export async function fetchWorkWorld(apiUrl: string, client: MemberSessionClient, workId: string, authenticated: boolean, signal: AbortSignal): Promise<WorkWorld> {
  if (!slug(workId)) throw invalid();
  checkCanceled(signal);
  const path = `/works/${encodeURIComponent(workId)}/wiki`;
  if (authenticated) {
    const value = await client.request(`/api/members${path}`, { signal }); checkCanceled(signal);
    return parseWorkWorld(value, workId);
  }
  const response = await fetch(apiUrl + path, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error(`세계관을 불러오지 못했습니다. (HTTP ${response.status})`);
  const value: unknown = await response.json(); checkCanceled(signal);
  const result = parseWorkWorld(value, workId);
  if (result.scope.mode !== 'automatic' || result.scope.chapterNumber !== 0 || result.scope.readChapterNumber !== 0) throw invalid();
  return result;
}

/** 수동 공개 범위를 저장하거나 읽은 범위를 따르는 자동 설정으로 되돌립니다.
 * @param client - 현재 회원의 세션 요청 클라이언트입니다.
 * @param workId - 작품 slug입니다.
 * @param chapterId - 수동 공개 회차이며 null이면 자동으로 되돌립니다.
 * @param signal - 범위 선택창 이탈·회원 전환에서 취소하는 신호입니다.
 * @returns 변경한 범위로 다시 계산한 설정집입니다.
 */
export async function setWorldRange(client: MemberSessionClient, workId: string, chapterId: string | null, signal?: AbortSignal): Promise<WorkWorld> {
  if (!slug(workId) || chapterId !== null && !id(chapterId)) throw invalid();
  checkCanceled(signal);
  const value = await client.request(`/api/members/works/${encodeURIComponent(workId)}/wiki/range`, { ...(chapterId === null
    ? { method: 'DELETE' }
    : { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chapterId }) }), ...(signal ? { signal } : {}) });
  checkCanceled(signal);
  const result = parseWorkWorld(value, workId);
  if (chapterId === null ? result.scope.mode !== 'automatic' : result.scope.mode !== 'manual' || result.scope.chapterId !== chapterId) throw invalid();
  return result;
}

function checkCanceled(signal?: AbortSignal) {
  if (signal?.aborted) { const failure = new Error('이전 공개 범위 요청이 취소됐습니다.'); failure.name = 'AbortError'; throw failure; }
}
// #endregion
