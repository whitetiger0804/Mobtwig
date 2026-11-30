/** 작품 검색 API가 반환하는 작품 종류입니다. */
export type WorkSearchKind = 'book' | 'magazine' | 'novel';

/** 검색 API에 전달할 작품 분류입니다. */
export type WorkSearchFilter = 'all' | WorkSearchKind;

/** 검색 설정에서 적용한 추가 조건입니다. */
export interface WorkSearchOptions {
  /** 서버 카테고리 식별자이며 null이면 전체입니다. */
  categoryId: string | null;
  /** 공개 유료 상품이 있는 작품과 무료 작품을 구분합니다. */
  price: 'all' | 'free' | 'paid';
  /** 최신순·인기순·평점순 중 선택한 정렬입니다. */
  sort: 'latest' | 'popular' | 'rating';
  /** 포함할 첫 발행일이며 빈 문자열이면 하한을 제한하지 않습니다. */
  publishedFrom: string;
  /** 포함할 마지막 발행일이며 빈 문자열이면 상한을 제한하지 않습니다. */
  publishedTo: string;
}

/** 기존 검색과 동일한 전체 조건·최신순 초기값입니다. */
export const defaultWorkSearchOptions: WorkSearchOptions = {
  categoryId: null, price: 'all', sort: 'latest', publishedFrom: '', publishedTo: '',
};

/** DB에 등록한 검색용 카테고리입니다. */
export interface WorkSearchCategory {
  /** 큰 DB 식별자도 손실 없이 보존하는 문자열입니다. */
  id: string;
  /** 화면에 표시할 카테고리 이름입니다. */
  name: string;
}

/**
 * 입력한 날짜의 실제 존재 여부와 시작·종료 순서를 확인합니다.
 * @param options - 적용하려는 검색 조건입니다.
 * @returns 잘못된 입력 안내이며 정상일 때 null입니다.
 */
export function validateWorkSearchOptions(options: WorkSearchOptions): string | null {
  for (const value of [options.publishedFrom, options.publishedTo]) {
    if (value === '') continue;
    const date = new Date(`${value}T00:00:00Z`);
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000-')
      || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      return '발행일을 YYYY-MM-DD 형식의 실제 날짜로 입력해 주세요.';
    }
  }
  if (options.publishedFrom !== '' && options.publishedTo !== '' && options.publishedFrom > options.publishedTo) {
    return '발행일 시작 날짜는 종료 날짜보다 늦을 수 없습니다.';
  }
  return null;
}

/**
 * 검색 설정에 사용할 실제 서버 카테고리를 불러옵니다.
 * @param apiUrl - 선택한 서버의 기본 주소입니다.
 * @param signal - 화면을 닫을 때 요청을 취소합니다.
 * @returns 서버 표시 순서의 카테고리입니다.
 */
export async function fetchWorkSearchCategories(apiUrl: string, signal: AbortSignal): Promise<WorkSearchCategory[]> {
  const response = await fetch(`${apiUrl}/works/search-filters`, { signal });
  if (!response.ok) throw new Error(`검색 설정을 불러오지 못했습니다. (HTTP ${response.status})`);
  const data: unknown = await response.json();
  if (data === null || typeof data !== 'object' || !('categories' in data) || !Array.isArray(data.categories)) {
    throw new Error('검색 카테고리 형식이 올바르지 않습니다.');
  }
  return data.categories.map((item: unknown) => {
    if (item === null || typeof item !== 'object' || !('id' in item) || !('name' in item)
      || typeof item.id !== 'string' || !/^[1-9][0-9]*$/.test(item.id)
      || typeof item.name !== 'string' || item.name.trim() === '') {
      throw new Error('검색 카테고리 형식이 올바르지 않습니다.');
    }
    return { id: item.id, name: item.name };
  });
}

/** 공개 작품 검색 결과입니다. */
export interface WorkSearchResult {
  /** 작품 상세 API에 전달하는 slug입니다. */
  id: string;
  /** 검색 결과에 표시할 작품 제목입니다. */
  title: string;
  /** 작품 표지 주소입니다. */
  imageUrl: string;
  /** 작품 종류입니다. */
  kind: WorkSearchKind;
}

/** 검색 응답이 작품 배열인지 확인하고 표시 가능한 형태로 반환합니다. */
function parseWorkSearchResults(value: unknown): WorkSearchResult[] {
  if (!Array.isArray(value)) throw new Error('검색 결과 형식이 올바르지 않습니다.');
  return value.map((item: unknown) => {
    if (item === null || typeof item !== 'object') throw new Error('검색 결과 형식이 올바르지 않습니다.');
    const result = item as Record<string, unknown>;
    if (typeof result.id !== 'string' || typeof result.title !== 'string'
      || typeof result.imageUrl !== 'string'
      || !['book', 'magazine', 'novel'].includes(result.kind as string)) {
      throw new Error('검색 결과 형식이 올바르지 않습니다.');
    }
    return {
      id: result.id,
      title: result.title,
      imageUrl: result.imageUrl,
      kind: result.kind as WorkSearchKind,
    };
  });
}

/**
 * 공개 작품 검색 API를 호출합니다.
 * @param apiUrl - 선택한 서버의 기본 주소입니다.
 * @param query - 검색할 작품 제목·저자·출판사의 일부입니다.
 * @param kind - 검색할 작품 종류입니다.
 * @param signal - 화면 이탈이나 조건 변경 시 요청을 취소합니다.
 * @param genre - 선택한 장르 이름이며 생략하면 장르를 제한하지 않습니다.
 * @param options - 카테고리·가격·정렬·발행일 조건이며 생략하면 기존 기본 검색을 사용합니다.
 * @returns 조건에 일치하는 공개 작품입니다.
 */
export async function searchWorks(
  apiUrl: string,
  query: string,
  kind: WorkSearchFilter,
  signal: AbortSignal,
  genre?: string,
  options: WorkSearchOptions = defaultWorkSearchOptions,
): Promise<WorkSearchResult[]> {
  const parameters = new URLSearchParams({ query, kind });
  if (genre !== undefined) parameters.set('genre', genre);
  if (options.categoryId !== null) parameters.set('categoryId', options.categoryId);
  if (options.price !== 'all') parameters.set('price', options.price);
  if (options.sort !== 'latest') parameters.set('sort', options.sort);
  if (options.publishedFrom !== '') parameters.set('publishedFrom', options.publishedFrom);
  if (options.publishedTo !== '') parameters.set('publishedTo', options.publishedTo);
  const response = await fetch(`${apiUrl}/works?${parameters}`, { signal });
  if (!response.ok) throw new Error(`검색 요청을 처리하지 못했습니다. (HTTP ${response.status})`);
  return parseWorkSearchResults(await response.json());
}
