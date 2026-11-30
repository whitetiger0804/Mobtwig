import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { defaultWorkSearchOptions, fetchWorkSearchCategories, searchWorks, validateWorkSearchOptions } from '../src/workSearch.ts';

/** 실제 HTTP 응답으로 검색 요청과 응답 계약을 검사하고 포트를 정리합니다. */
async function startServer(context, respond) {
  const server = createServer(respond);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('기존 검색 호출은 추가 조건 없이 기존 query·kind·genre 계약을 유지합니다.', async context => {
  const requests = [];
  const apiUrl = await startServer(context, (request, response) => {
    requests.push(new URL(request.url, 'http://local').searchParams);
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('[]');
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await searchWorks(apiUrl, '작품 %_!', 'all', signal), []);
  await searchWorks(apiUrl, '작품', 'novel', signal, '판타지');
  assert.deepEqual([...requests[0]], [['query', '작품 %_!'], ['kind', 'all']]);
  assert.deepEqual([...requests[1]], [['query', '작품'], ['kind', 'novel'], ['genre', '판타지']]);
});

test('적용한 카테고리·가격·정렬·발행일과 장르를 같은 검색 요청에 전달합니다.', async context => {
  let parameters;
  const work = { id: 'book-quiet', title: '고요', imageUrl: '/media/book.png', kind: 'book' };
  const apiUrl = await startServer(context, (request, response) => {
    parameters = new URL(request.url, 'http://local').searchParams;
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([work]));
  });
  const options = { categoryId: '9007199254740993', price: 'paid', sort: 'rating', publishedFrom: '2026-01-01', publishedTo: '2026-11-24' };
  assert.deepEqual(await searchWorks(apiUrl, '고요', 'book', new AbortController().signal, '판타지', options), [work]);
  for (const [name, value] of Object.entries(options)) assert.equal(parameters.get(name), value);
  assert.equal(parameters.get('genre'), '판타지');
  assert.deepEqual(defaultWorkSearchOptions, { categoryId: null, price: 'all', sort: 'latest', publishedFrom: '', publishedTo: '' });
});

test('카테고리는 서버 이름과 문자열 식별자·표시 순서를 그대로 사용합니다.', async context => {
  const categories = [{ id: '9007199254740993', name: '사회·문화' }, { id: '3', name: '문학' }];
  const apiUrl = await startServer(context, (request, response) => {
    assert.equal(request.url, '/works/search-filters');
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ categories }));
  });
  assert.deepEqual(await fetchWorkSearchCategories(apiUrl, new AbortController().signal), categories);
});

test('잘못된 검색·카테고리 응답과 HTTP 실패를 빈 결과로 숨기지 않습니다.', async context => {
  let status = 200;
  let body = '{}';
  const apiUrl = await startServer(context, (_, response) => {
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(body);
  });
  const signal = new AbortController().signal;
  await assert.rejects(searchWorks(apiUrl, 'a', 'all', signal), /검색 결과 형식/);
  for (const value of [{}, { categories: null }, { categories: [{ id: 1, name: '과학' }] }, { categories: [{ id: '1', name: '' }] }]) {
    body = JSON.stringify(value);
    await assert.rejects(fetchWorkSearchCategories(apiUrl, signal), /검색 카테고리 형식/);
  }
  status = 503;
  await assert.rejects(searchWorks(apiUrl, 'a', 'all', signal), /HTTP 503/);
  await assert.rejects(fetchWorkSearchCategories(apiUrl, signal), /HTTP 503/);
});

test('검색 기간은 실제 날짜만 허용하고 양끝 포함·한쪽만 지정·초기화를 지원합니다.', () => {
  const validate = (publishedFrom, publishedTo = '') => validateWorkSearchOptions({ ...defaultWorkSearchOptions, publishedFrom, publishedTo });
  assert.equal(validate('', ''), null);
  assert.equal(validate('2024-02-29'), null);
  assert.equal(validate('', '2026-11-24'), null);
  assert.equal(validate('2026-11-24', '2026-11-24'), null);
  for (const value of ['2026-02-29', '2026-04-31', '2026-13-01', '0000-01-01', '2026-2-01', 'not-a-date']) {
    assert.match(validate(value), /실제 날짜/);
  }
  assert.match(validate('2026-11-24', '2026-11-23'), /늦을 수 없습니다/);
});

test('화면 이탈로 취소한 검색과 카테고리 요청은 중단합니다.', async context => {
  const apiUrl = await startServer(context, () => {});
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(searchWorks(apiUrl, 'a', 'all', controller.signal), { name: 'AbortError' });
  await assert.rejects(fetchWorkSearchCategories(apiUrl, controller.signal), { name: 'AbortError' });
});

test('검색 설정은 적용 전 기존 조건을 보존하고 적용·재열기·초기화를 연결합니다.', async () => {
  const require = createRequire(import.meta.url);
  const ts = require('typescript');
  const source = readFileSync(new URL('../src/CatalogScreens.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const app = { searchFilters: { ...defaultWorkSearchOptions }, closed: 0,
    setSearchFilters(value) { this.searchFilters = value; }, back() { this.closed += 1; } };
  // 실제 화면의 이벤트를 실행하고, 네이티브 렌더링과 네트워크 경계만 대신합니다.
  const mount = async () => {
    const state = [];
    let cursor = 0;
    let mounted = false;
    let effect;
    const exports = {};
    const jsx = (type, props) => ({ type, props });
    runInNewContext(compiled, { exports, AbortController, require: name => {
      if (name === 'react') return {
        useState(initial) {
          const index = cursor++;
          if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
          return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
        },
        useEffect(callback) { if (!mounted) effect = callback; },
      };
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (name === 'react-native') return { View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', StyleSheet: { create: value => value } };
      if (name === './appState') return { useApp: () => ({ ...app, setSearchFilters: value => app.setSearchFilters(value), back: () => app.back() }) };
      if (name === './serverConnection') return { useApiUrl: () => 'http://search.test' };
      if (name === './workSearch') return { defaultWorkSearchOptions, validateWorkSearchOptions,
        fetchWorkSearchCategories: async () => [{ id: '8', name: '사회·문화' }] };
      if (name === './ui') return { Action: 'Action', Chip: 'Chip', Title: 'Title', colors: {}, s: {} };
      return {};
    } });
    const render = () => { cursor = 0; const tree = exports.FiltersScreen(); mounted = true; return tree; };
    render();
    effect();
    await Promise.resolve();
    return render;
  };
  const nodes = value => value === null || typeof value !== 'object' ? []
    : Array.isArray(value) ? value.flatMap(nodes) : [value, ...Object.values(value.props ?? {}).flatMap(nodes)];
  const byLabel = (render, label) => nodes(render()).find(node => node.props?.label === label);
  let render = await mount();
  byLabel(render, '사회·문화').props.onPress();
  byLabel(render, '유료').props.onPress();
  byLabel(render, '평점순').props.onPress();
  assert.deepEqual(app.searchFilters, defaultWorkSearchOptions);
  assert.equal(byLabel(render, '적용').props.disabled, false);
  byLabel(render, '적용').props.onPress();
  assert.equal(app.searchFilters.categoryId, '8');
  assert.equal(app.searchFilters.price, 'paid');
  assert.equal(app.searchFilters.sort, 'rating');
  assert.equal(app.closed, 1);
  render = await mount();
  assert.equal(byLabel(render, '사회·문화').props.selected, true);
  assert.equal(byLabel(render, '유료').props.selected, true);
  const reset = nodes(render()).find(node => node.type === 'Pressable' && node.props.children?.props.children === '초기화');
  reset.props.onPress();
  assert.equal(app.searchFilters.price, 'paid');
  byLabel(render, '적용').props.onPress();
  assert.deepEqual({ ...app.searchFilters }, defaultWorkSearchOptions);
});
