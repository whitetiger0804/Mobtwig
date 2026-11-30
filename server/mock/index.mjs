import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// #region 서버 파일과 응답 유틸리티

const mockDirectory = dirname(fileURLToPath(import.meta.url));
const supportedKinds = new Set(['all', 'book', 'magazine', 'novel']);

/**
 * 정적 이미지 디렉터리의 일반 PNG 파일만 URL 허용 목록에 등록합니다.
 *
 * @param directory - 현재 탐색할 디렉터리입니다.
 * @param prefix - 이미지의 공개 URL 경로입니다.
 * @returns 심볼릭 링크를 제외한 URL과 실제 파일 경로의 대응표입니다.
 */
async function collectAssets(directory, prefix = '/media') {
  const assets = new Map();

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filePath = join(directory, entry.name);
    const publicPath = `${prefix}/${entry.name}`;

    if (entry.isDirectory()) {
      for (const [url, path] of await collectAssets(filePath, publicPath)) {
        assets.set(url, path);
      }
    } else if (entry.isFile() && entry.name.endsWith('.png')) {
      assets.set(publicPath, filePath);
    }
  }

  return assets;
}

/**
 * 한글 JSON 응답을 UTF-8로 전송합니다.
 *
 * @param response - 진행 중인 HTTP 응답입니다.
 * @param status - HTTP 상태 코드입니다.
 * @param body - 직렬화할 응답 본문입니다.
 */
function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

/** 작품 예시에 실제로 있는 카테고리를 첫 등장 순서대로 검색 선택지로 만듭니다. */
function searchCategories(works) {
  return [...new Set(works.map(work => work.category))].map((name, index) => ({ id: String(index + 1), name }));
}

/** 검색 발행일의 형식과 실제 날짜를 검증합니다. 생략은 기간 제한 없음입니다. */
function validSearchDate(value) {
  if (value === null) return true;
  const date = new Date(`${value}T00:00:00Z`);
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) && !value.startsWith('0000-')
    && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// #endregion

// #region 간이 서버

/**
 * 정해진 화면 구성과 작품 정보, 이미지를 제공하는 테스트용 HTTP 서버를 생성합니다.
 *
 * @remarks
 * 실제 DB를 사용하지 않습니다. JSON은 요청할 때마다 읽으므로 파일 수정 후
 * 앱에서 새로고침하면 화면 구성과 작품 정보 변경을 확인할 수 있습니다.
 * 생성한 서버의 수신 시작과 종료는 호출자가 관리합니다.
 *
 * @param options - 테스트에서 사용할 파일 경로 설정입니다.
 * @param options.fixturePath - 네 종류의 화면 응답이 담긴 JSON 파일입니다.
 * @param options.worksPath - 작품 ID별 상세 정보가 담긴 JSON 배열 파일입니다.
 * @param options.workGenresPath - 작품 ID별 장르 이름 목록을 담은 JSON 파일입니다.
 * @param options.recentWorksPath - 최근 본 작품 고정 예시가 담긴 JSON 배열 파일입니다.
 * @param options.libraryPath - 내 서재 고정 예시가 담긴 JSON 배열 파일입니다.
 * @param options.assetsRoot - 실제 서버와 공유하는 테스트용 PNG 이미지의 최상위 디렉터리입니다.
 * @returns 아직 포트를 열지 않은 Node HTTP 서버입니다.
 */
export async function createMockServer({
  fixturePath = join(mockDirectory, 'fixtures', 'home.json'),
  worksPath = join(mockDirectory, 'fixtures', 'works.json'),
  workGenresPath = join(mockDirectory, 'fixtures', 'work-genres.json'),
  chaptersPath = join(mockDirectory, 'fixtures', 'chapter-text.json'),
  recentWorksPath = join(mockDirectory, 'fixtures', 'recent-works.json'),
  libraryPath = join(mockDirectory, 'fixtures', 'library.json'),
  assetsRoot = join(mockDirectory, '..', 'src', 'main', 'resources', 'static', 'media'),
} = {}) {
  const assets = await collectAssets(assetsRoot);

  return createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      sendJson(response, 405, { error: 'GET 요청만 사용할 수 있습니다.' });
      return;
    }

    let pathname;
    let url;

    try {
      url = new URL(request.url, 'http://mock.local');
      pathname = decodeURIComponent(request.url.split('?')[0]);
    } catch {
      sendJson(response, 400, { error: '요청 주소가 올바르지 않습니다.' });
      return;
    }

    if (pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').includes('..')) {
      sendJson(response, 404, { error: '요청한 리소스가 없습니다.' });
      return;
    }

    if (pathname === '/health') {
      sendJson(response, 200, { status: 'ok', service: 'mobtwig-mock' });
      return;
    }

    if (pathname === '/sdui/home') {
      const kinds = url.searchParams.getAll('kind');

      if (kinds.length !== 1 || !supportedKinds.has(kinds[0])) {
        sendJson(response, 400, { error: 'kind는 all, book, magazine, novel 중 하나여야 합니다.' });
        return;
      }

      try {
        const fixtures = JSON.parse(await readFile(fixturePath, 'utf8'));
        const home = fixtures[kinds[0]];

        if (home === undefined) {
          throw new Error('요청한 화면 응답이 JSON에 없습니다.');
        }

        sendJson(response, 200, home);
      } catch {
        sendJson(response, 500, { error: '화면 응답 파일을 읽지 못했습니다.' });
      }

      return;
    }

    if (pathname === '/works/search-filters') {
      try {
        const works = JSON.parse(await readFile(worksPath, 'utf8'));
        sendJson(response, 200, { categories: searchCategories(works) });
      } catch {
        sendJson(response, 500, { error: '검색 카테고리를 읽지 못했습니다.' });
      }
      return;
    }

    if (pathname === '/works') {
      const queries = url.searchParams.getAll('query');
      const kinds = url.searchParams.getAll('kind');
      const genres = url.searchParams.getAll('genre');
      const query = queries[0]?.trim();
      const genre = genres.length === 0 ? null : genres[0].trim();
      if (queries.length !== 1 || !query || [...query].length > 200 || kinds.length > 1 || genres.length > 1
          || (kinds.length === 1 && !supportedKinds.has(kinds[0]))
          || (genre !== null && (!genre || [...genre].length > 50))) {
        sendJson(response, 400, { error: '검색어는 1~200자, 장르는 1~50자이며 검색어·종류·장르는 각각 한 번만 지정하십시오.' });
        return;
      }
      const kind = kinds.length === 0 ? 'all' : kinds[0];
      const categoryId = url.searchParams.get('categoryId');
      const price = url.searchParams.get('price') ?? 'all';
      const sort = url.searchParams.get('sort') ?? 'latest';
      const publishedFrom = url.searchParams.get('publishedFrom');
      const publishedTo = url.searchParams.get('publishedTo');
      if (['categoryId', 'price', 'sort', 'publishedFrom', 'publishedTo'].some(name => url.searchParams.getAll(name).length > 1)
        || (categoryId !== null && (!/^[1-9][0-9]{0,18}$/.test(categoryId) || BigInt(categoryId) > 9223372036854775807n))
        || !['all', 'free', 'paid'].includes(price) || !['latest', 'popular', 'rating'].includes(sort)
        || !validSearchDate(publishedFrom) || !validSearchDate(publishedTo)
        || (publishedFrom !== null && publishedTo !== null && publishedFrom > publishedTo)) {
        sendJson(response, 400, { error: '카테고리·가격·정렬·발행일 검색 조건이 올바르지 않습니다.' });
        return;
      }
      try {
        const works = JSON.parse(await readFile(worksPath, 'utf8'));
        const categories = searchCategories(works);
        const workGenres = genre === null ? null : JSON.parse(await readFile(workGenresPath, 'utf8'));
        const matches = works.filter(work => (kind === 'all' || work.kind === kind)
          && (genre === null || workGenres[work.id]?.includes(genre))
          && (categoryId === null || categories.find(category => category.id === categoryId)?.name === work.category)
          && (publishedFrom === null || (work.publishedAt != null && work.publishedAt >= publishedFrom))
          && (publishedTo === null || (work.publishedAt != null && work.publishedAt <= publishedTo))
          // 상품 미설정은 실제 서버와 동일하게 무료입니다. 예시에 상품을 넣으면 공개 시각까지 검사합니다.
          && (price === 'all' || (price === 'paid') === (work.products ?? []).some(product => product.price > 0
            && (product.chapterId == null || (product.publishedAt != null && new Date(product.publishedAt).getTime() <= Date.now()))))
          && [work.title, work.author, work.publisher].some(value => value.toLowerCase().includes(query.toLowerCase())))
          .sort((left, right) => (sort === 'popular' ? (right.statistics?.wishlists ?? 0) - (left.statistics?.wishlists ?? 0) : 0)
            || (sort !== 'latest' ? (right.statistics?.rating ?? 0) - (left.statistics?.rating ?? 0) : 0)
            || (right.publishedAt ?? '').localeCompare(left.publishedAt ?? ''))
          .map(({ id, title, imageUrl, kind }) => ({ id, title, imageUrl, kind }));
        sendJson(response, 200, matches);
      } catch {
        sendJson(response, 500, { error: '검색할 작품 정보를 읽지 못했습니다.' });
      }
      return;
    }

    // 인증 없이 고정 예시를 반환합니다. 기록(POST)은 제공하지 않습니다.
    if (pathname === '/api/members/recent-works') {
      try {
        sendJson(response, 200, JSON.parse(await readFile(recentWorksPath, 'utf8')));
      } catch {
        sendJson(response, 500, { error: '최근 본 작품 파일을 읽지 못했습니다.' });
      }
      return;
    }

    if (pathname === '/api/members/library') {
      const kinds = url.searchParams.getAll('kind');
      const kind = kinds[0] ?? 'all';
      if (kinds.length > 1 || !supportedKinds.has(kind)) {
        sendJson(response, 400, { error: 'kind는 all, book, magazine, novel 중 하나를 한 번만 지정해야 합니다.' });
        return;
      }

      // 최근 본 작품과 마찬가지로 세션과 무관한 고정 예시만 제공한다.
      try {
        const library = JSON.parse(await readFile(libraryPath, 'utf8'));
        if (!Array.isArray(library)) throw new Error('서재 응답은 배열이어야 합니다.');
        sendJson(response, 200, kind === 'all' ? library : library.filter(work => work.kind === kind));
      } catch {
        sendJson(response, 500, { error: '서재 응답 파일을 읽지 못했습니다.' });
      }
      return;
    }

    const chapterMatch = /^\/works\/([^/]+)\/chapters\/([^/]+)$/.exec(pathname);
    if (chapterMatch) {
      if (!/^[a-z0-9-]{1,120}$/.test(chapterMatch[1]) || !/^[A-Za-z0-9_-]{1,80}$/.test(chapterMatch[2])) {
        sendJson(response, 400, { message: '식별자가 올바르지 않습니다.' }); return;
      }
      try {
        const works = JSON.parse(await readFile(worksPath, 'utf8'));
        const work = works.find(item => item.id === chapterMatch[1]);
        const index = work?.contents.findIndex(item => item.id === chapterMatch[2]) ?? -1;
        if (!work || index < 0) { sendJson(response, 404, { message: '공개된 회차가 없습니다.' }); return; }
        const texts = JSON.parse(await readFile(chaptersPath, 'utf8'));
        const text = texts[work.id]?.[chapterMatch[2]];
        if (!text) { sendJson(response, 503, { message: '본문이 준비되지 않았습니다.' }); return; }
        const body = text.body.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const contents = work.contents.map((item, i) => ({ id: item.id, title: item.title, number: i + 1 }));
        sendJson(response, 200, { workId: work.id, workTitle: work.title, kind: work.kind,
          chapter: contents[index], contents, currentIndex: index,
          previous: contents[index - 1] ?? null, next: contents[index + 1] ?? null,
          body, characterCount: body.length, contentVersion: text.contentVersion,
          contentHash: createHash('sha256').update(body, 'utf8').digest('hex') });
      } catch { sendJson(response, 503, { message: '본문을 제공할 수 없습니다.' }); }
      return;
    }

    const workMatch = /^\/works\/([^/]+)$/.exec(pathname);

    if (workMatch) {
      try {
        const works = JSON.parse(await readFile(worksPath, 'utf8'));
        const work = works.find((item) => item.id === workMatch[1]);

        if (work === undefined) {
          sendJson(response, 404, { error: '요청한 작품이 없습니다.' });
          return;
        }

        sendJson(response, 200, work);
      } catch {
        sendJson(response, 500, { error: '작품 정보 파일을 읽지 못했습니다.' });
      }

      return;
    }

    const assetPath = assets.get(pathname);

    if (assetPath !== undefined) {
      try {
        const image = await readFile(assetPath);
        response.writeHead(200, { 'Content-Type': 'image/png' });
        response.end(image);
      } catch {
        sendJson(response, 500, { error: '이미지 파일을 읽지 못했습니다.' });
      }

      return;
    }

    sendJson(response, 404, { error: '요청한 리소스가 없습니다.' });
  });
}

// #endregion

// #region 명령행 실행

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const host = process.env.MOCK_HOST ?? '127.0.0.1';
  const port = Number(process.env.MOCK_PORT ?? '8090');

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('MOCK_PORT에는 1부터 65535까지의 정수를 지정해야 합니다.');
  }

  const server = await createMockServer();
  server.listen(port, host, () => {
    console.log(`Mobtwig 간이 서버가 http://${host}:${port} 에서 실행 중입니다.`);
    console.log('종료하려면 Ctrl+C를 누르십시오.');
  });
}

// #endregion
