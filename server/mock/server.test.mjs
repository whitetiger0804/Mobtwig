import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMockServer } from './index.mjs';
import { readMemberLibrary } from '../../client/src/purchases.ts';

// #region 테스트 서버와 요청 유틸리티

const mockDirectory = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(mockDirectory, 'fixtures', 'home.json');
const worksPath = join(mockDirectory, 'fixtures', 'works.json');
const fixtures = JSON.parse(await readFile(fixturePath, 'utf8'));
const works = JSON.parse(await readFile(worksPath, 'utf8'));
const libraryPath = join(mockDirectory, 'fixtures', 'library.json');

test('서재 예시는 클라이언트 응답 계약을 충족하고 종류별로 원래 순서를 유지합니다.', async context => {
  const base = await startServer(context);
  const path = '/api/members/library';
  const client = { request: async path => {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return response.json();
  } };
  const all = await readMemberLibrary(client, 'all');
  assert.deepEqual(all.map(work => work.id), ['novel-record', 'book-quiet', 'magazine-frame', 'novel-dungeon']);
  assert.deepEqual(all.map(work => work.libraryStatus), ['READING', 'WANT_TO_READ', 'READING', 'COMPLETED']);
  for (const entry of all) {
    const work = works.find(work => work.id === entry.id);
    assert.ok(work);
    assert.deepEqual(Object.keys(entry).sort(),
      ['author', 'hasNextChapter', 'id', 'imageUrl', 'kind', 'lastReadChapterNumber', 'libraryStatus', 'statistics', 'title']);
    for (const key of ['title', 'author', 'kind', 'imageUrl']) assert.equal(entry[key], work[key]);
    if (entry.kind === 'novel') {
      assert.deepEqual(Object.keys(entry.statistics).sort(), ['chapterCount', 'recommendations', 'views']);
      assert.equal(entry.statistics.chapterCount, work.contents.length);
    }
    if (entry.lastReadChapterNumber !== null) {
      assert.ok(entry.lastReadChapterNumber <= work.contents.length);
      assert.equal(entry.hasNextChapter, entry.lastReadChapterNumber < work.contents.length);
    }
  }
  assert.deepEqual(await client.request(path), all);
  for (const kind of ['book', 'magazine', 'novel']) {
    assert.deepEqual(await readMemberLibrary(client, kind), all.filter(work => work.kind === kind));
  }
});

test('서재 예시에는 세션을 사용하지 않고 쓰기 요청과 잘못된 종류를 거절합니다.', async context => {
  const base = await startServer(context);
  const url = base + '/api/members/library';
  const anonymous = await fetch(url);
  assert.equal(anonymous.status, 200);
  const extra = await fetch(url + '?memberId=another', { headers: { Cookie: 'MEMBER_SESSION=ignored' } });
  assert.equal(extra.status, 200);
  assert.equal(extra.headers.get('Set-Cookie'), null);
  assert.deepEqual(await extra.json(), await anonymous.json());

  for (const query of ['kind=', 'kind=other', 'kind=BOOK', 'kind=book&kind=book', 'kind=all&kind=novel']) {
    const invalid = await fetch(url + '?' + query);
    assert.equal(invalid.status, 400, query);
    assert.equal(typeof (await invalid.json()).error, 'string');
  }
  const write = await fetch(url, { method: 'POST' });
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('Allow'), 'GET');
});

test('서재 예시는 파일 갱신과 빈 목록을 반영하고 파일 오류는 500으로 반환합니다.', async context => {
  const copied = await copyFixture(context, libraryPath);
  const base = await startServer(context, { libraryPath: copied });
  const url = base + '/api/members/library';
  const all = await (await fetch(url)).json();
  await writeFile(copied, JSON.stringify(all.filter(work => work.kind === 'book')), 'utf8');
  const filtered = await fetch(url + '?kind=novel');
  assert.equal(filtered.status, 200);
  assert.deepEqual(await filtered.json(), []);
  await writeFile(copied, '[]', 'utf8');
  assert.deepEqual(await (await fetch(url)).json(), []);
  for (const invalid of ['{', '{}']) {
    await writeFile(copied, invalid, 'utf8');
    assert.equal((await fetch(url)).status, 500);
  }
  await unlink(copied);
  const missing = await fetch(url);
  assert.equal(missing.status, 500);
  assert.deepEqual(await missing.json(), { error: '서재 응답 파일을 읽지 못했습니다.' });
});

test('공개 검색은 제목·저자·출판사의 일부와 종류를 사용하고 네 필드만 반환합니다.', async context => {
  const base = await startServer(context);
  for (const [query, id] of [['과학', 'magazine-orbit'], ['한서윤', 'book-quiet'], ['모북출판', 'book-quiet']]) {
    const response = await fetch(`${base}/works?${new URLSearchParams({ query })}`);
    assert.equal(response.status, 200);
    const results = await response.json();
    assert.ok(results.some(work => work.id === id));
    for (const work of results) assert.deepEqual(Object.keys(work).sort(), ['id', 'imageUrl', 'kind', 'title']);
  }
  const response = await fetch(`${base}/works?${new URLSearchParams({ query: '모북출판', kind: 'book' })}`);
  assert.equal(response.status, 200);
  const results = await response.json();
  assert.ok(results.some(work => work.id === 'book-quiet'));
  assert.ok(results.every(work => work.kind === 'book'));
  assert.deepEqual(await (await fetch(`${base}/works?query=not-found-search-104`)).json(), []);
});

test('장르는 명시한 연결 목록으로 검색어·종류와 결합하며 무장르와 미등록 이름은 제외합니다.', async context => {
  const genreFile = await copyFixture(context, join(mockDirectory, 'fixtures', 'work-genres.json'));
  await writeFile(genreFile, JSON.stringify({ 'novel-library': ['판타지', '현대판타지'] }), 'utf8');
  const base = await startServer(context, { workGenresPath: genreFile });
  const query = works.find(work => work.id === 'novel-library').title;
  for (const genre of ['판타지', '현대판타지', ' \u00A0판타지\uFEFF ']) {
    const response = await fetch(base + '/works?' + new URLSearchParams({ query, kind: 'novel', genre }));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).map(work => work.id), ['novel-library']);
  }
  for (const parameters of [
    { query, kind: 'book', genre: '판타지' },
    { query, genre: '없는 장르' },
    { query: works[0].title, genre: '판타지' },
    { query, genre: '%' },
  ]) {
    assert.deepEqual(await (await fetch(base + '/works?' + new URLSearchParams(parameters))).json(), []);
  }
  assert.equal((await fetch(base + '/fixtures/work-genres.json')).status, 404);
});

test('검색어의 퍼센트·밑줄·느낌표·쉼표를 문자 그대로 검색합니다.', async context => {
  const copied = await copyFixture(context, worksPath);
  await writeFile(copied, JSON.stringify([
    { ...works[0], id: 'literal-work', title: '100% 자바_입문!, 실전' },
    { ...works[0], id: 'other-work', title: '100점 자바X입문' },
  ]), 'utf8');
  const base = await startServer(context, { worksPath: copied });
  for (const query of ['%', '_', '!', '입문!, 실전']) {
    const response = await fetch(`${base}/works?${new URLSearchParams({ query })}`);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).map(work => work.id), ['literal-work']);
  }
});

test('검색 조건의 누락·공백·중복·길이·종류 오류를 400으로 구분합니다.', async context => {
  const base = await startServer(context);
  for (const parameters of ['', 'query=', 'query=+%C2%A0', 'query=a&query=b', 'query=a&kind=',
    'query=a&kind=book&kind=book', 'query=a&kind=other', new URLSearchParams({ query: '😀'.repeat(201) }).toString(),
    'query=a&genre=', 'query=a&genre=+%C2%A0', 'query=a&genre=x&genre=x',
    new URLSearchParams({ query: 'a', genre: '😀'.repeat(51) }).toString()]) {
    assert.equal((await fetch(`${base}/works?${parameters}`)).status, 400, parameters);
  }
  const response = await fetch(`${base}/works?${new URLSearchParams({ query: '😀'.repeat(200) })}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  const genreBoundary = await fetch(base + '/works?' + new URLSearchParams({ query: 'a', genre: '😀'.repeat(50) }));
  assert.equal(genreBoundary.status, 200);
  assert.deepEqual(await genreBoundary.json(), []);
});

test('검색 선택지는 예시의 실제 카테고리이며 카테고리·가격·날짜·정렬을 결합합니다.', async context => {
  const copied = await copyFixture(context, worksPath);
  const samples = [
    { ...works[0], id: 'free-book', title: '검색 무료', category: '문학', publishedAt: '2026-01-01', statistics: { wishlists: 4, rating: 5 } },
    { ...works[0], id: 'paid-book', title: '검색 유료', category: '문학', publishedAt: '2026-01-02', products: [{ price: 300 }], statistics: { wishlists: 8, rating: 3 } },
    { ...works[0], id: 'zero-book', title: '검색 영원', category: '과학', publishedAt: '2026-01-03', products: [{ price: 0 }], statistics: { wishlists: 4, rating: 4 } },
  ];
  await writeFile(copied, JSON.stringify(samples), 'utf8');
  const base = await startServer(context, { worksPath: copied });
  assert.deepEqual(await (await fetch(base + '/works/search-filters')).json(), {
    categories: [{ id: '1', name: '문학' }, { id: '2', name: '과학' }],
  });
  const query = '/works?' + new URLSearchParams({ query: '검색' });
  const ids = async options => (await (await fetch(base + query + options)).json()).map(work => work.id);
  assert.deepEqual(await ids(''), ['zero-book', 'paid-book', 'free-book']);
  assert.deepEqual(await ids('&sort=popular'), ['paid-book', 'free-book', 'zero-book']);
  assert.deepEqual(await ids('&sort=rating'), ['free-book', 'zero-book', 'paid-book']);
  assert.deepEqual(await ids('&price=free'), ['zero-book', 'free-book']);
  assert.deepEqual(await ids('&price=paid&categoryId=1&publishedFrom=2026-01-02&publishedTo=2026-01-02&kind=book'), ['paid-book']);
  assert.deepEqual(await ids('&categoryId=2&price=paid'), []);
  assert.deepEqual(await ids('&categoryId=999'), []);
  assert.deepEqual(await ids('&publishedTo=2026-01-01'), ['free-book']);
  assert.deepEqual(await ids('&publishedFrom=2026-01-03'), ['zero-book']);
  assert.ok((await (await fetch(base + query)).json()).every(work => Object.keys(work).length === 4));
});

test('웹소설 유료 조건은 현재 공개한 유료 회차가 하나라도 있을 때만 일치합니다.', async context => {
  const copied = await copyFixture(context, worksPath);
  const work = { ...works.find(work => work.kind === 'novel'), products: [
    { chapterId: '1', price: 0, publishedAt: '2020-01-01T00:00:00Z' },
    { chapterId: '2', price: 100, publishedAt: '2099-01-01T00:00:00Z' },
    { chapterId: '3', price: 100, publishedAt: null },
  ] };
  await writeFile(copied, JSON.stringify([work]), 'utf8');
  const base = await startServer(context, { worksPath: copied });
  const url = base + '/works?' + new URLSearchParams({ query: work.title, kind: 'novel', price: 'paid' });
  assert.deepEqual(await (await fetch(url)).json(), []);
  work.products[1].publishedAt = '2020-01-01T00:00:00Z';
  await writeFile(copied, JSON.stringify([work]), 'utf8');
  assert.deepEqual((await (await fetch(url)).json()).map(work => work.id), [work.id]);
});

test('추가 검색 조건의 중복·잘못된 식별자·선택값·실제 없는 날짜를 거절합니다.', async context => {
  const base = await startServer(context);
  for (const parameters of ['categoryId=', 'categoryId=0', 'categoryId=-1', 'categoryId=9999999999999999999',
    'categoryId=1&categoryId=1', 'price=', 'price=other', 'price=all&price=all', 'sort=oldest', 'sort=latest&sort=rating',
    'publishedFrom=', 'publishedFrom=0000-01-01', 'publishedFrom=2026-02-29', 'publishedTo=2026-4-01',
    'publishedFrom=2026-02-01&publishedTo=2026-01-01', 'publishedTo=2026-01-01&publishedTo=2026-01-01']) {
    assert.equal((await fetch(`${base}/works?query=a&${parameters}`)).status, 400, parameters);
  }
  assert.equal((await fetch(`${base}/works?query=a&publishedFrom=2024-02-29`)).status, 200);
});

/**
 * 실제 HTTP 서버를 임시 포트에서 실행하고 테스트 종료 시 닫습니다.
 *
 * @param context - 종료 후 정리를 등록할 테스트 컨텍스트입니다.
 * @param options - 간이 서버 생성 옵션입니다.
 * @returns 실행 중인 서버의 기본 URL입니다.
 */
async function startServer(context, options) {
  const server = await createMockServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeIdleConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

/**
 * URL 정규화 없이 입력한 경로를 보내 경로 탐색 차단을 검증합니다.
 *
 * @param baseUrl - 실행 중인 간이 서버 주소입니다.
 * @param path - 그대로 전송할 HTTP 요청 경로입니다.
 * @returns HTTP 상태와 문자열 본문입니다.
 */
async function requestRawPath(baseUrl, path) {
  return new Promise((resolve, reject) => {
    const outgoing = request(baseUrl, { path }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
      response.on('error', reject);
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

/**
 * 원본 예시를 보존하면서 수정 가능한 임시 JSON 파일을 준비합니다.
 *
 * @param context - 임시 파일 정리를 등록할 테스트 컨텍스트입니다.
 * @param sourcePath - 복사할 원본 JSON 파일의 경로입니다.
 * @returns 복사한 JSON 파일의 경로입니다.
 */
async function copyFixture(context, sourcePath = fixturePath) {
  const prefix = join(tmpdir(), 'mobtwig-sdui-test-');
  const directory = await mkdtemp(prefix);
  const copiedFixture = join(directory, basename(sourcePath));
  await copyFile(sourcePath, copiedFixture);
  context.after(async () => {
    assert.ok(directory.startsWith(prefix));
    await rm(directory, { recursive: true, force: true });
  });
  return copiedFixture;
}

// #endregion

// #region 실제 HTTP 응답 검증

test('상태 확인과 웹 개발용 CORS 헤더를 반환합니다.', async (context) => {
  const baseUrl = await startServer(context);
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'ok', service: 'mobtwig-mock' });
});

test('네 종류의 제목·순서·항목 수를 JSON 원문대로 반환합니다.', async (context) => {
  const baseUrl = await startServer(context);

  for (const kind of ['all', 'book', 'magazine', 'novel']) {
    const response = await fetch(`${baseUrl}/sdui/home?kind=${kind}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), fixtures[kind]);
  }
});

test('빈 최근 작품과 빈 최근 도서에 항목을 추가하지 않습니다.', async (context) => {
  const baseUrl = await startServer(context);
  const all = await (await fetch(`${baseUrl}/sdui/home?kind=all`)).json();
  const book = await (await fetch(`${baseUrl}/sdui/home?kind=book`)).json();
  assert.deepEqual(all.sections.find((section) => section.id === 'recent-works').items, []);
  assert.deepEqual(book.sections.find((section) => section.id === 'recent-books').items, []);
});

test('도서 홈은 작품 목록 앞의 상단 자리에 오늘의 책 요소를 보냅니다.', async (context) => {
  const baseUrl = await startServer(context);
  const response = await fetch(`${baseUrl}/sdui/home?kind=book`);
  assert.equal(response.status, 200);
  const home = await response.json();
  assert.equal(home.sections[0].type, 'featuredWork');
  assert.equal(home.sections[0].items[0].label, '오늘의 책');
  assert.equal(home.sections[0].items[0].title, '나를 돌보는 연습');
  assert.equal(home.sections[0].items[0].imageUrl, '/media/covers/도서/나를 돌보는 연습.png');
  assert.ok(home.sections.findIndex((section) => section.type === 'workShelf') > 0);
});

test('응답에서 사용하는 이미지 17개를 실제 PNG로 제공합니다.', async (context) => {
  const baseUrl = await startServer(context);
  const urls = new Set(Object.values(fixtures).flatMap((home) => home.sections)
    .flatMap((section) => section.items)
    .filter((item) => item.imageUrl)
    .map((item) => item.imageUrl));
  assert.equal(urls.size, 17);

  for (const url of urls) {
    assert.ok(url.startsWith('/media/'));
    const response = await fetch(new URL(url, baseUrl));
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get('content-type'), 'image/png', url);
    const body = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...body.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], url);
    assert.ok(body.length > 1000, url);
  }
});

test('홈의 작품 16개를 같은 ID·제목·표지의 상세 정보로 연결합니다.', async (context) => {
  const baseUrl = await startServer(context);
  const homeWorks = new Map();

  for (const kind of ['all', 'book', 'magazine', 'novel']) {
    const response = await fetch(`${baseUrl}/sdui/home?kind=${kind}`);
    const home = await response.json();

    for (const section of home.sections.filter((item) => ['workShelf', 'featuredWork'].includes(item.type))) {
      for (const work of section.items) {
        homeWorks.set(work.id, work);
      }
    }
  }

  assert.equal(homeWorks.size, 16);
  assert.equal(works.length, 16);
  assert.equal(new Set(works.map((work) => work.id)).size, 16);
  assert.deepEqual(Object.fromEntries(['book', 'magazine', 'novel'].map((kind) => [
    kind, works.filter((work) => work.kind === kind).length,
  ])), { book: 6, magazine: 5, novel: 5 });

  for (const [id, homeWork] of homeWorks) {
    const response = await fetch(`${baseUrl}/works/${id}`);
    assert.equal(response.status, 200, id);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const detail = await response.json();
    assert.deepEqual(detail, works.find((work) => work.id === id), id);
    assert.equal(detail.title, homeWork.title, id);
    assert.equal(detail.imageUrl, homeWork.imageUrl, id);
    assert.equal('sections' in detail, false, id);
    assert.equal('type' in detail, false, id);

    for (const field of ['author', 'description', 'publisher', 'category', 'fileFormat']) {
      assert.equal(typeof detail[field], 'string', `${id}: ${field}`);
      assert.ok(detail[field].length > 0, `${id}: ${field}`);
    }

    assert.match(detail.publishedAt, /^\d{4}-\d{2}-\d{2}$/, id);
    assert.ok(detail.contents.length > 0, id);
    assert.equal(new Set(detail.contents.map((item) => item.id)).size, detail.contents.length, id);
    assert.ok(detail.contents.every((item) => typeof item.id === 'string' && item.title.length > 0), id);
  }

  const care = works.find((work) => work.id === 'book-care');
  assert.equal(care.author, '서지온');
  assert.equal(care.publisher, '모북출판');
  assert.equal(care.publishedAt, '2026-09-18');
  assert.equal(care.pageCount, 248);
  const orbit = works.find((work) => work.id === 'magazine-orbit');
  assert.equal(orbit.issue, '2026.10 · VOL.08');
  assert.equal(orbit.publicationCycle, '월간');
  assert.deepEqual(works.find((work) => work.id === 'novel-record').statistics, {
    views: 12000, recommendations: 486, rating: 4.8,
  });
});

test('없는 작품과 상세 하위 경로를 거절하고 작품 파일 자체는 공개하지 않습니다.', async (context) => {
  const baseUrl = await startServer(context);

  for (const id of ['missing-work', '__proto__', 'constructor']) {
    const response = await fetch(`${baseUrl}/works/${id}`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: '요청한 작품이 없습니다.' });
  }

  for (const path of ['/works/', '/works/book-care/contents', '/works/book%2Fcare', '/fixtures/works.json']) {
    assert.equal((await fetch(`${baseUrl}${path}`)).status, 404, path);
  }

  assert.equal((await requestRawPath(baseUrl, '/works/%2e%2e%2ffixtures%2fworks.json')).status, 404);
  assert.equal((await requestRawPath(baseUrl, '/works/%XX')).status, 400);
  const response = await fetch(`${baseUrl}/works/book-care`, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET');
});

test('상세 정보를 매번 읽어 소개 변경과 빈 목차를 서버 재시작 없이 반영합니다.', async (context) => {
  const copiedWorks = await copyFixture(context, worksPath);
  const baseUrl = await startServer(context, { worksPath: copiedWorks });
  const endpoint = `${baseUrl}/works/${works[0].id}`;
  assert.deepEqual(await (await fetch(endpoint)).json(), works[0]);

  const modified = structuredClone(works);
  modified[0].description = '변경된 작품 소개를 그대로 반환합니다.';
  modified[0].contents = [];
  delete modified[0].quote;
  await writeFile(copiedWorks, JSON.stringify(modified), 'utf8');
  assert.deepEqual(await (await fetch(endpoint)).json(), modified[0]);
  assert.deepEqual(await (await fetch(`${baseUrl}/sdui/home?kind=all`)).json(), fixtures.all);
});

test('작품 JSON 오류와 파일 부재에 500을 반환하고 파일 경로는 노출하지 않습니다.', async (context) => {
  const copiedWorks = await copyFixture(context, worksPath);
  const baseUrl = await startServer(context, { worksPath: copiedWorks });

  for (const invalid of ['{invalid', '{}']) {
    await writeFile(copiedWorks, invalid, 'utf8');
    const response = await fetch(`${baseUrl}/works/book-care`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: '작품 정보 파일을 읽지 못했습니다.' });
  }

  await unlink(copiedWorks);
  const missing = await fetch(`${baseUrl}/works/book-care`);
  assert.equal(missing.status, 500);
  assert.deepEqual(await missing.json(), { error: '작품 정보 파일을 읽지 못했습니다.' });
});

test('최근 본 작품을 클라이언트 형식과 최근 본 순서로 반환하고 기록 요청은 거절합니다.', async (context) => {
  const baseUrl = await startServer(context);
  const response = await fetch(`${baseUrl}/api/members/recent-works`);
  assert.equal(response.status, 200);
  const recent = await response.json();

  assert.ok(Array.isArray(recent) && recent.length > 0 && recent.length <= 20);
  assert.equal(new Set(recent.map((item) => item.id)).size, recent.length);
  for (const item of recent) {
    assert.deepEqual(Object.keys(item), ['id', 'title', 'imageUrl', 'kind', 'lastReadAt']);
    assert.ok(['book', 'novel', 'magazine'].includes(item.kind));
    assert.ok(Number.isFinite(Date.parse(item.lastReadAt)));
    const work = works.find((candidate) => candidate.id === item.id);
    assert.deepEqual({ id: item.id, title: item.title, imageUrl: item.imageUrl, kind: item.kind },
      { id: work.id, title: work.title, imageUrl: work.imageUrl, kind: work.kind });
  }
  const times = recent.map((item) => Date.parse(item.lastReadAt));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));

  const write = await fetch(`${baseUrl}/api/members/recent-works/${recent[0].id}`, { method: 'POST' });
  assert.equal(write.status, 405);
});

test('잘못된 종류·메서드·없는 리소스를 명시적인 상태 코드로 거절합니다.', async (context) => {
  const baseUrl = await startServer(context);

  for (const query of ['', '?kind=', '?kind=unknown', '?kind=book&kind=novel']) {
    const response = await fetch(`${baseUrl}/sdui/home${query}`);
    assert.equal(response.status, 400);
  }

  for (const path of ['/missing', '/media/missing.png', '/fixtures/home.json']) {
    assert.equal((await fetch(`${baseUrl}${path}`)).status, 404);
  }

  const response = await fetch(`${baseUrl}/sdui/home?kind=all`, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET');
});

test('인코딩한 상위 경로와 Windows 구분자로 자산 외부 파일을 읽을 수 없습니다.', async (context) => {
  const baseUrl = await startServer(context);

  for (const path of [
    '/media/../fixtures/home.json',
    '/media/%2e%2e/fixtures/home.json',
    '/media/%2e%2e%2ffixtures%2fhome.json',
    '/media/%2e%2e%5cfixtures%5chome.json',
    '/media/%00.png',
  ]) {
    const response = await requestRawPath(baseUrl, path);
    assert.equal(response.status, 404, path);
    assert.deepEqual(JSON.parse(response.body), { error: '요청한 리소스가 없습니다.' });
  }

  assert.equal((await requestRawPath(baseUrl, '/media/%XX')).status, 400);
});

test('서버 재시작 없이 제목·순서·항목 수 변경과 빈 화면을 반영합니다.', async (context) => {
  const copiedFixture = await copyFixture(context);
  const baseUrl = await startServer(context, { fixturePath: copiedFixture });
  const initial = await (await fetch(`${baseUrl}/sdui/home?kind=all`)).json();
  assert.deepEqual(initial, fixtures.all);

  const modified = structuredClone(fixtures);
  modified.all.sections.reverse();
  const shelf = modified.all.sections.find((section) => section.id === 'recommended-works');
  shelf.title = '서버에서 변경한 작품 목록';
  const sampleItem = shelf.items[0];
  shelf.items = Array.from({ length: 9 }, (_, index) => ({ ...sampleItem, id: `changed-${index}` }));
  await writeFile(copiedFixture, JSON.stringify(modified), 'utf8');

  const changed = await (await fetch(`${baseUrl}/sdui/home?kind=all`)).json();
  assert.deepEqual(changed, modified.all);
  assert.equal(changed.sections.find((section) => section.id === 'recommended-works').items.length, 9);

  modified.all.sections = [];
  await writeFile(copiedFixture, JSON.stringify(modified), 'utf8');
  assert.deepEqual(await (await fetch(`${baseUrl}/sdui/home?kind=all`)).json(), { version: 1, sections: [] });
});

test('JSON 오류와 파일 부재를 성공 응답으로 숨기거나 서버 경로를 노출하지 않습니다.', async (context) => {
  const copiedFixture = await copyFixture(context);
  const baseUrl = await startServer(context, { fixturePath: copiedFixture });
  await writeFile(copiedFixture, '{invalid', 'utf8');
  const malformed = await fetch(`${baseUrl}/sdui/home?kind=all`);
  assert.equal(malformed.status, 500);
  assert.deepEqual(await malformed.json(), { error: '화면 응답 파일을 읽지 못했습니다.' });

  await unlink(copiedFixture);
  const missing = await fetch(`${baseUrl}/sdui/home?kind=all`);
  assert.equal(missing.status, 500);
  assert.deepEqual(await missing.json(), { error: '화면 응답 파일을 읽지 못했습니다.' });
});

// #endregion
