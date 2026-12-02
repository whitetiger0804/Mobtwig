// #region 의존성 가져오기
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Line, Path, Text as SvgText } from 'react-native-svg';
import { useApp } from './appState';
import { useApiUrl } from './serverConnection';
import { useMemberAuth } from './memberAuth';
import { EmptyState } from './EmptyState';
import { Action, colors, Icon, IconButton, ModalPanel, s } from './ui';
import { fetchWorkWorld, isOpenWorldEntry, setWorldRange, type OpenWorldEntry, type WorkWorld, type WorldEntryType } from './workWorld';
// #endregion

// #region 세계관 화면
/** 설정집 분류에 대응하는 기존 시안의 색상과 이름입니다. */
const entryTypes: Record<WorldEntryType, { label: string; color: string }> = {
  CHARACTER: { label: '인물', color: '#45714A' }, WORLD: { label: '세계관', color: '#8B9054' },
  ITEM: { label: '사물', color: '#9A784F' }, CONCEPT: { label: '고유 설정', color: '#668995' },
};

/** 작품의 공개된 항목과 관계를 요약 탭에 표시합니다. */
export function WorldScreen() { return <WorldPage terms={false} />; }
/** 같은 공개 범위에 속한 용어와 설명을 검색·열람합니다. */
export function WorldTermsScreen() { return <WorldPage terms />; }

/** 두 탭에 같은 작품·공개 범위·조회 상태를 적용합니다. */
function WorldPage({ terms }: { terms: boolean }) {
  const app = useApp();
  const apiUrl = useApiUrl();
  const { state: auth, client } = useMemberAuth();
  const workId = app.baseRoute.workId;
  const [revision, setRevision] = useState(0);
  const owner = useMemo(() => ({}), [apiUrl, client, workId, auth.status, auth.generation, auth.member?.id, revision]);
  const [result, setResult] = useState<{ owner: object; data: WorkWorld | null; error: string } | null>(null);
  const data = result?.owner === owner ? result.data : null;
  const error = !workId ? '작품을 선택해 주십시오.' : result?.owner === owner ? result.error : '';
  const [query, setQuery] = useState('');
  const [entryType, setEntryType] = useState<WorldEntryType | 'all'>('all');
  const [selection, setSelection] = useState<{ source: WorkWorld; id: string } | null>(null);
  const [rangeOpen, setRangeOpen] = useState<WorkWorld | null>(null);
  const [movingGraph, setMovingGraph] = useState<WorkWorld | null>(null);
  const selectedEntry = data && selection?.source === data ? data.entries.find(entry => entry.id === selection.id) : null;
  const selected = selectedEntry && isOpenWorldEntry(selectedEntry) ? selectedEntry : null;
  const active = useRef<{ owner: object; data: WorkWorld | null; range: WorkWorld | null } | null>(null);
  useLayoutEffect(() => {
    active.current = { owner, data, range: rangeOpen };
    return () => { active.current = null; };
  }, [owner, data, rangeOpen]);

  useEffect(() => {
    const controller = new AbortController();
    setSelection(null); setRangeOpen(null); setQuery(''); setEntryType('all');
    if (!workId) return;
    if (auth.status === 'checking') return;
    void fetchWorkWorld(apiUrl, client, workId, auth.status === 'authenticated', controller.signal)
      .then(data => { if (!controller.signal.aborted && active.current?.owner === owner) setResult({ owner, data, error: '' }); })
      .catch(failure => { if (!controller.signal.aborted && active.current?.owner === owner) setResult({ owner, data: null,
        error: failure instanceof Error ? failure.message : '세계관을 불러오지 못했습니다.' }); });
    return () => controller.abort();
  }, [owner]);

  const entries = data?.entries.filter(entry => (entryType === 'all' || entry.type === entryType)
    && (query.trim() === '' || isOpenWorldEntry(entry)
      && (entry.name + ' ' + entry.summary).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))) ?? [];
  return <View style={styles.world}>
    <View style={styles.header}>
      <IconButton icon="back" label="세계관에서 돌아가기" onPress={app.back} />
      <Text style={[s.subtitle, styles.title]}>세계관</Text>
      <View style={styles.tabs}>{(['요약', '용어'] as const).map((label, index) => {
        const active = terms === (index === 1);
        return <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: active }}
          onPress={() => app.navigate({ ...app.baseRoute, screen: index === 0 ? 'world' : 'worldTerms' }, false, true)}
          style={[styles.tab, active && styles.tabSelected]}><Text style={[s.text, styles.tabLabel, active && styles.selectedText]}>{label}</Text></Pressable>;
      })}</View>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      {error ? <View style={styles.feedback}><Text accessibilityRole="alert" style={s.error}>{error}</Text><Action label="다시 불러오기" onPress={() => setRevision(value => value + 1)} /></View>
        : !data ? <ActivityIndicator accessibilityLabel="세계관 불러오는 중" color={colors.green} /> : <>
          <View style={styles.identity}>
            {!!data.work.imageUrl && <Image source={{ uri: new URL(data.work.imageUrl, apiUrl + '/').href }} style={styles.cover} />}
            <Text style={[s.subtitle, styles.workTitle]}>{data.work.title}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="세계관 공개 범위 변경" style={styles.scope}
              onPress={() => auth.status === 'authenticated' ? setRangeOpen(data) : app.navigate({ screen: 'login' })}>
              <Icon name="lock" size={13} color={colors.green} />
              <Text style={styles.scopeText}>{data.scope.mode === 'automatic' ? '읽은 범위' : '직접 설정'} · {data.scope.chapterNumber}화</Text>
            </Pressable>
          </View>
          <Text style={[s.subtitle, styles.sectionTitle]}>{terms ? '고유 용어' : '전체 관계도'}</Text>
          {terms ? <>
            <View accessibilityRole="radiogroup" accessibilityLabel="설정집 유형" style={styles.typeFilters}>
              {([['all', '전체'], ...Object.entries(entryTypes).map(([type, item]) => [type, item.label])] as [WorldEntryType | 'all', string][]).map(([type, label]) =>
                <Pressable key={type} accessibilityRole="radio" accessibilityLabel={`설정집 ${label}`} accessibilityState={{ checked: entryType === type }}
                  onPress={() => setEntryType(type)} style={[styles.typeFilter, entryType === type && styles.typeFilterSelected]}>
                  <Text style={[s.text, entryType === type && styles.selectedText]}>{label}</Text>
                </Pressable>)}
            </View>
            <View style={styles.search}><Icon name="search" size={18} /><TextInput accessibilityLabel="세계관 용어 검색" value={query} onChangeText={setQuery} placeholder="용어 검색" placeholderTextColor={colors.muted} style={[s.text, styles.searchInput]} /></View>
            {entries.length === 0 ? <EmptyState title="표시할 고유 용어가 없습니다." /> : entries.map(entry => <Pressable key={entry.id}
              accessibilityRole="button" disabled={!isOpenWorldEntry(entry)} onPress={() => { if (isOpenWorldEntry(entry)) setSelection({ source: data, id: entry.id }); }} style={styles.term}>
              <View style={s.row}><View style={[styles.dot, { backgroundColor: entryTypes[entry.type].color }]} /><Text style={s.subtitle}>{isOpenWorldEntry(entry) ? entry.name : `${entry.revealChapterNumber}화에서 공개`}</Text>{!isOpenWorldEntry(entry) && <Icon name="lock" size={15} color={colors.muted} />}</View>
              {isOpenWorldEntry(entry) && <Text style={[s.muted, styles.summary]}>{entry.summary}</Text>}
            </Pressable>)}
          </> : <>
            <View style={styles.legend}>{Object.entries(entryTypes).map(([type, item]) => <View key={type} style={styles.legendItem}><View style={[styles.dot, { backgroundColor: item.color }]} /><Text style={styles.legendText}>{item.label}</Text></View>)}</View>
            {data.entries.length === 0 ? <EmptyState title="표시할 세계관이 없습니다." /> : <WorldGraph data={data} moving={movingGraph === data}
              onMovingChange={moving => setMovingGraph(moving ? data : null)} onSelect={entry => setSelection({ source: data, id: entry.id })} />}
          </>}
        </>}
    </ScrollView>
    <View style={styles.footer}><Action label="본문으로 돌아가기" onPress={app.back} /></View>
    {data && rangeOpen === data && auth.status === 'authenticated' && <WorldRange data={data} onClose={() => setRangeOpen(null)} onSaved={next => {
      if (active.current?.owner !== owner || active.current.data !== data || active.current.range !== data) return;
      setResult({ owner, data: next, error: '' }); setSelection(null); setRangeOpen(null);
    }} />}
    <Modal visible={selected !== null} transparent animationType="none" onRequestClose={() => setSelection(null)}>
      <View style={styles.backdrop}><Pressable accessibilityLabel="세계관 설명 닫기" onPress={() => setSelection(null)} style={StyleSheet.absoluteFill} />
        <ModalPanel visible={selected !== null} style={styles.panel}>
          <View style={s.row}><Text style={[s.title, styles.workTitle]}>{selected?.name}</Text><IconButton icon="close" label="닫기" onPress={() => setSelection(null)} /></View>
          <ScrollView contentContainerStyle={styles.entryBody}>
            {!!selected?.tagline && <Text style={[s.muted, styles.summary]}>{selected.tagline}</Text>}
            <Text style={s.subtitle}>{selected?.summary}</Text><Text style={[s.text, styles.definition]}>{selected?.body}</Text>
          </ScrollView>
        </ModalPanel>
      </View>
    </Modal>
  </View>;
}

/** 지도 가장자리 밖으로 빈 공간을 끌어오지 않도록 이동 범위를 제한합니다. */
function graphOffset(x: number, y: number, width: number, height: number, viewportWidth: number, viewportHeight: number) {
  return { x: Math.max(Math.min(0, viewportWidth - width), Math.min(0, x)),
    y: Math.max(Math.min(0, viewportHeight - height), Math.min(0, y)) };
}

/** 이동 모드에서만 지도를 조작하고, 서버가 공개한 관계만 연결합니다. */
function WorldGraph({ data, moving, onMovingChange, onSelect }: { data: WorkWorld; moving: boolean;
  onMovingChange: (moving: boolean) => void; onSelect: (entry: OpenWorldEntry) => void }) {
  const [viewportWidth, setViewportWidth] = useState(320);
  const width = Math.max(viewportWidth, 540);
  const columns = 3;
  const cell = width / columns;
  const height = Math.ceil(data.entries.length / columns) * 120 + 28;
  const viewportHeight = Math.min(height, 320);
  const [offset, setOffset] = useState<{ source: WorkWorld; x: number; y: number } | null>(null);
  const point = offset?.source === data ? graphOffset(offset.x, offset.y, width, height, viewportWidth, viewportHeight) : { x: 0, y: 0 };
  const owner = useMemo(() => ({}), [data, moving, viewportWidth]);
  const active = useRef<object | null>(null);
  const current = useRef(point);
  const start = useRef<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    active.current = owner;
    return () => { active.current = null; start.current = null; };
  }, [owner]);
  useLayoutEffect(() => { current.current = point; }, [point.x, point.y, owner]);
  function move(x: number, y: number) {
    if (!moving || active.current !== owner) return;
    const next = graphOffset(x, y, width, height, viewportWidth, viewportHeight);
    setOffset({ source: data, ...next });
  }
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: (_event, gesture) => moving && active.current === owner && gesture.numberActiveTouches === 1,
    onMoveShouldSetPanResponder: (_event, gesture) => moving && active.current === owner && gesture.numberActiveTouches === 1
      && Math.hypot(gesture.dx, gesture.dy) > 6,
    onPanResponderGrant: () => { if (active.current === owner) start.current = current.current; },
    onPanResponderMove: (_event, gesture) => { if (start.current && gesture.numberActiveTouches === 1) move(start.current.x + gesture.dx, start.current.y + gesture.dy); },
    onPanResponderRelease: () => { if (active.current === owner) start.current = null; },
    onPanResponderTerminate: () => { if (active.current === owner) start.current = null; },
    onPanResponderTerminationRequest: () => active.current !== owner || start.current === null,
    onShouldBlockNativeResponder: () => moving && active.current === owner,
  }), [owner]);
  const positions = new Map(data.entries.map((entry, index) => [entry.id, { x: cell * (index % columns + 0.5), y: 64 + Math.floor(index / columns) * 120 }]));
  return <View style={styles.graph}>
    <Pressable accessibilityRole="switch" accessibilityLabel="관계도 이동" accessibilityState={{ checked: moving }}
      onPress={() => onMovingChange(!moving)} style={styles.graphMode}><Text style={s.text}>{moving ? '관계도 이동 켜짐 · 끄기' : '관계도 이동 켜기'}</Text></Pressable>
    <Text style={s.muted}>{moving ? '지도 안은 끌어서 이동하고, 지도 밖은 화면을 스크롤합니다. 항목을 열려면 이동을 꺼 주세요.' : '화면을 위아래로 스크롤하거나 공개 항목을 선택하세요.'}</Text>
    {moving && <View style={styles.graphControls}>
      {([['왼쪽', 120, 0], ['오른쪽', -120, 0], ['위쪽', 0, 120], ['아래쪽', 0, -120]] as const).map(([label, x, y]) => {
        const next = graphOffset(point.x + x, point.y + y, width, height, viewportWidth, viewportHeight);
        const disabled = next.x === point.x && next.y === point.y;
        return <Pressable key={label} accessibilityRole="button" accessibilityLabel={`관계도 ${label} 보기`} disabled={disabled}
          onPress={() => move(point.x + x, point.y + y)} style={styles.graphControl}><Text style={[s.text, disabled && s.muted]}>{label}</Text></Pressable>;
      })}
      <Pressable accessibilityRole="button" accessibilityLabel="관계도 처음 위치" onPress={() => move(0, 0)} style={styles.graphControl}><Text style={s.text}>처음 위치</Text></Pressable>
    </View>}
    <View accessibilityLabel="세계관 관계도" style={[styles.map, { height: viewportHeight }]} onLayout={event => setViewportWidth(event.nativeEvent.layout.width)} {...pan.panHandlers}>
    <View style={{ width, height, transform: [{ translateX: point.x }, { translateY: point.y }] }}>
    <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
      {data.relations.map(relation => {
        const from = positions.get(relation.fromEntryId)!; const to = positions.get(relation.toEntryId)!;
        if (from.y === to.y) return <Path key={relation.id}
          d={`M ${from.x} ${from.y - 33} C ${from.x} ${from.y - 62}, ${to.x} ${to.y - 62}, ${to.x} ${to.y - 33}`}
          fill="none" stroke="#A9B6A0" strokeWidth={1.5} />;
        return <Line key={relation.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#A9B6A0" strokeWidth={1.5} />;
      })}
      {data.relations.map(relation => {
        const from = positions.get(relation.fromEntryId)!; const to = positions.get(relation.toEntryId)!;
        return <SvgText key={relation.id} x={(from.x + to.x) / 2} y={from.y === to.y ? from.y - 42 : (from.y + to.y) / 2 - 8} textAnchor="middle" fill={colors.ink} fontSize={10}>{relation.label}</SvgText>;
      })}
    </Svg>
    {data.entries.map(entry => {
      const point = positions.get(entry.id)!; const open = isOpenWorldEntry(entry);
      return <Pressable key={entry.id} accessibilityRole="button" disabled={moving || !open} onPress={() => { if (!moving && isOpenWorldEntry(entry)) onSelect(entry); }}
        style={[styles.node, { left: point.x - 47, top: point.y - 33, borderColor: entryTypes[entry.type].color }]}>
        {open ? <Text numberOfLines={2} style={styles.nodeLabel}>{entry.name}</Text> : <><Icon name="lock" size={16} color={colors.muted} /><Text style={styles.lockLabel}>{entry.revealChapterNumber}화 공개</Text></>}
      </Pressable>;
    })}
    </View></View>
    <Text style={s.subtitle}>공개된 연결 관계</Text>
    {data.relations.length === 0 ? <Text style={s.muted}>현재 범위에서 공개된 연결 관계가 없습니다.</Text> : data.relations.map(relation => {
      const from = data.entries.find(entry => entry.id === relation.fromEntryId);
      const to = data.entries.find(entry => entry.id === relation.toEntryId);
      return from && to && isOpenWorldEntry(from) && isOpenWorldEntry(to)
        ? <Text key={relation.id} style={s.text}>{from.name} · {relation.label} · {to.name}</Text> : null;
    })}
  </View>;
}

/** 공개 회차를 선택하고 읽은 범위보다 넓힐 때만 스포일러 동의를 받습니다. */
function WorldRange({ data, onClose, onSaved }: { data: WorkWorld; onClose: () => void; onSaved: (value: WorkWorld) => void }) {
  const { client, state: auth } = useMemberAuth();
  const pending = useRef<AbortController | null>(null);
  const active = useRef(false);
  const [chapterId, setChapterId] = useState(data.scope.mode === 'manual' ? data.scope.chapterId : null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; pending.current?.abort(); pending.current = null; };
  }, [client, auth.generation, data]);
  const spoiler = chapterId !== null && (data.chapters.find(chapter => chapter.id === chapterId)?.number ?? 0) > data.scope.readChapterNumber;
  async function save() {
    if (!active.current || pending.current || client.getSnapshot().generation !== auth.generation || spoiler && !confirmed
        || chapterId !== null && !data.chapters.some(chapter => chapter.id === chapterId)) return;
    const controller = new AbortController(); pending.current = controller;
    const current = () => active.current && pending.current === controller && !controller.signal.aborted && client.getSnapshot().generation === auth.generation;
    setBusy(true); setError('');
    try { const next = await setWorldRange(client, data.work.id, chapterId, controller.signal); if (current()) onSaved(next); }
    catch (failure) { if (current()) setError(failure instanceof Error ? failure.message : '공개 범위를 변경하지 못했습니다.'); }
    finally { if (current()) setBusy(false); if (pending.current === controller) pending.current = null; }
  }
  const close = () => { if (!pending.current) onClose(); };
  return <Modal transparent animationType="none" onRequestClose={close}>
    <View style={styles.backdrop}><Pressable accessibilityLabel="공개 범위 닫기" disabled={busy} onPress={close} style={StyleSheet.absoluteFill} />
      <ModalPanel visible style={styles.panel}>
        <View style={s.row}><Text style={[s.subtitle, styles.workTitle]}>공개 범위</Text><IconButton icon="close" label="닫기" disabled={busy} onPress={close} /></View>
        <ScrollView style={styles.chapterList}>
          {[{ id: null, title: '읽은 범위에 맞춤' }, ...data.chapters.map(chapter => ({ id: chapter.id, title: `${chapter.number}화 · ${chapter.title}` }))].map(item => <Pressable key={item.id ?? 'automatic'} accessibilityRole="radio" accessibilityState={{ checked: chapterId === item.id }} disabled={busy}
            onPress={() => { setChapterId(item.id); setConfirmed(false); }} style={styles.chapter}>
            <Text style={[s.text, styles.workTitle, chapterId === item.id && styles.selectedText]}>{item.title}</Text>{chapterId === item.id && <Icon name="check" color={colors.green} size={18} />}
          </Pressable>)}
        </ScrollView>
        {spoiler && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: confirmed }} disabled={busy} onPress={() => setConfirmed(value => !value)} style={styles.consent}>
          <View style={[styles.checkbox, confirmed && styles.checkboxSelected]}>{confirmed && <Icon name="check" color={colors.green} size={14} />}</View>
          <Text style={[s.text, styles.workTitle]}>선택한 회차까지 스포일러를 포함해 표시합니다.</Text>
        </Pressable>}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        <Action label={busy ? '적용 중' : '적용'} disabled={busy || spoiler && !confirmed} onPress={() => void save()} />
      </ModalPanel>
    </View>
  </Modal>;
}
// #endregion

// #region 세계관 스타일
const styles = StyleSheet.create({
  world: { flex: 1, backgroundColor: '#FFFFFF' },
  header: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 20 },
  title: { flex: 1, fontSize: 20, marginLeft: 13 },
  tabs: { width: 129, height: 38, padding: 4, borderRadius: 20, backgroundColor: '#F2F6ED', flexDirection: 'row' },
  tab: { flex: 1, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  tabSelected: { backgroundColor: '#FFFFFF' }, tabLabel: { fontSize: 12, color: '#625D50' },
  selectedText: { color: colors.green, fontWeight: '700' },
  body: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 18 },
  feedback: { paddingVertical: 24, gap: 18 },
  identity: { minHeight: 100, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', borderBottomWidth: 1, borderColor: colors.line, paddingVertical: 14, gap: 12 },
  cover: { width: 40, height: 60, borderRadius: 4 }, workTitle: { flex: 1 },
  scope: { minHeight: 32, borderRadius: 16, backgroundColor: colors.pale, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 4 },
  scopeText: { fontSize: 11, color: colors.green },
  sectionTitle: { marginTop: 20, marginBottom: 12, fontSize: 18 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 15, marginBottom: 18 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 }, dot: { width: 7, height: 7, borderRadius: 4 },
  legendText: { fontSize: 11, color: colors.muted }, map: { borderRadius: 20, backgroundColor: '#F2F6ED', overflow: 'hidden' },
  graph: { gap: 12 }, graphMode: { minHeight: 44, justifyContent: 'center', padding: 10, borderWidth: 1, borderColor: colors.green, borderRadius: 12 },
  graphControls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  graphControl: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12 },
  node: { position: 'absolute', width: 94, minHeight: 66, borderRadius: 18, borderWidth: 1.5, padding: 9, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', gap: 4 },
  nodeLabel: { color: colors.ink, fontSize: 12, fontWeight: '600', textAlign: 'center' }, lockLabel: { color: colors.muted, fontSize: 10 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderColor: colors.line, marginBottom: 8 },
  searchInput: { flex: 1, minHeight: 44 }, term: { paddingVertical: 16, gap: 8, borderBottomWidth: 1, borderColor: colors.line }, summary: { lineHeight: 22 },
  typeFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  typeFilter: { minHeight: 40, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 16, borderWidth: 1, borderColor: colors.line },
  typeFilterSelected: { backgroundColor: colors.pale, borderColor: colors.green },
  footer: { paddingHorizontal: 24, paddingVertical: 12 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: 20 },
  panel: { width: '100%', maxWidth: 520, alignSelf: 'center', maxHeight: '85%', backgroundColor: '#FFFFFF', padding: 20, borderRadius: 20, gap: 12 },
  entryBody: { gap: 14, paddingVertical: 12 }, definition: { lineHeight: 25 }, chapterList: { maxHeight: 320 },
  chapter: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderColor: colors.line, gap: 8 },
  consent: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 8 },
  checkbox: { width: 20, height: 20, borderWidth: 1, borderColor: colors.muted, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  checkboxSelected: { borderColor: colors.green },
});
// #endregion
