// #region 의존성 가져오기
import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Font from 'expo-font';
import { AppProvider, kindLabel, useApp, type Route, type Screen } from './src/appState';
import { EmptyState } from './src/EmptyState';
import { MemberAuthProvider, useMemberAuth } from './src/memberAuth';
import { RecentWorksProvider } from './src/recentWorksContext';
import { LoadingScreens } from './src/LoadingScreens';
import { loadReadingPreferences, type ReadingPreferences } from './src/readingPreferences';
import { readingFontNames, readingFonts, type ReadingFont } from './src/readingFonts';
import { loadLibraryTab, type LibraryTab } from './src/libraryPreferences';
import { ServerConnectionProvider } from './src/serverConnection';
import { Action, colors, Icon, IconButton, ModalPanel, s, Title } from './src/ui';
import { DetailScreen, FallbackScreen, FiltersScreen, HomeScreen, LibraryManageScreen, LibraryScreen, RecentScreen, RecordsScreen, SearchScreen, ShareScreen } from './src/CatalogScreens';
import { AccountScreen, FavoritesScreen, LoginScreen, MyScreen, PasswordScreen, PasswordRecoveryScreen, PurchaseHistoryScreen, ReadingSettingsScreen, SignupScreen, WithdrawScreen } from './src/AccountScreens';
import { CommentComposeScreen, CommunityBoardScreen, CommunityScreen, PostMenuScreen, PostScreen, ReportScreen, WritePostScreen } from './src/CommunityScreens';
import { ReviewCommentsScreen, ReviewsScreen, ReviewWriteScreen } from './src/ReviewScreens';
import { ImageFullScreen, ReadingScreen } from './src/ReadingScreens';
import { WorldScreen, WorldTermsScreen } from './src/WorldScreens';
import { NotificationsScreen } from './src/NotificationScreens';
import { WorkLinkProvider, useWorkLink } from './src/WorkLinkProvider';
// #endregion

// #region 읽기 글꼴
/** 번들에 포함한 읽기 글꼴 파일입니다. */
const readingFontSources: Record<ReadingFont, Font.FontSource> = {
  "기본 명조": require("./assets/fonts/NotoSerifKR/NotoSerifKR-Regular.otf"),
  "기본 고딕": require("./assets/fonts/NotoSansKR/NotoSansKR-Regular.otf"),
  "나눔명조": require("./assets/fonts/NanumMyeongjo/NanumMyeongjo-Regular.ttf"),
  "나눔고딕": require("./assets/fonts/NanumGothic/NanumGothic-Regular.ttf"),
  "고운바탕": require("./assets/fonts/GowunBatang/GowunBatang-Regular.ttf"),
  "고운돋움": require("./assets/fonts/GowunDodum/GowunDodum-Regular.ttf"),
  "함렛": require("./assets/fonts/Hahmlet/Hahmlet[wght].ttf"),
  "플렉스고딕": require("./assets/fonts/Pretendard/Pretendard-Regular.otf"),
};
// #endregion

// #region 화면 제목
/** 각 화면의 공통 헤더에 표시하는 고정 제목입니다. */
const titles: Record<Screen, string> = {
  linkError: '작품 링크',
  home: '홈', search: '통합 검색', detail: '작품 상세', reader: '독서', media: '앱북',
  world: '세계관', worldTerms: '세계관 용어', imageFull: '이미지 확대', library: '내 서재', records: '밑줄과 책갈피', recent: '최근 본 작품',
  community: '커뮤니티', communityBoard: '게시판', post: '게시글', writePost: '글쓰기',
  reviews: '독자 리뷰', reviewWrite: '리뷰 쓰기', reviewComments: '댓글',
  login: '로그인', signup: '회원가입', my: '마이', account: '계정 설정',
  password: '비밀번호 변경', passwordRecovery: '비밀번호 찾기', withdraw: '회원 탈퇴', readingSettings: '읽기 설정', purchaseHistory: '구매 내역', favorites: '즐겨찾기',
  filters: '검색 설정', share: '공유', libraryManage: '서재 관리',
  postMenu: '게시글 메뉴', report: '게시글 신고', commentCompose: '댓글 작성',
  events: '이벤트', notifications: '알림', webFallback: '공유 작품',
};
// #endregion

// #region 화면 선택
/**
 * 선택된 화면 이름에 대응하는 화면 컴포넌트를 구성합니다.
 *
 * @remarks
 * 화면 이동용 탭과 작품 식별자를 전달하며 업무 데이터 조회나 인증 검사를 수행하지 않습니다.
 * 이벤트·알림 화면도 {@link EmptyState}를 표시합니다.
 *
 * @param props - 표시할 화면과 선택 탭입니다.
 * @returns 선택된 화면의 React 요소입니다.
 */
function Content({ route }: {
  /** 표시할 화면 이름과 화면 내 선택 탭입니다. */
  route: Route;
}) {
  switch (route.screen) {
    case 'linkError': return <View style={s.page}><Text accessibilityRole="alert" style={s.error}>올바른 모북이 작품 링크가 아닙니다.</Text></View>;
    case 'home': return <HomeScreen route={route} />;
    case 'search': return <SearchScreen route={route} />;
    case 'filters': return <FiltersScreen />;
    case 'detail': return <DetailScreen route={route} />;
    case 'reader':
    case 'media': return <ReadingScreen />;
    case 'world': return <WorldScreen />;
    case 'worldTerms': return <WorldTermsScreen />;
    case 'imageFull': return <ImageFullScreen />;
    case 'library': return <LibraryScreen />;
    case 'libraryManage': return <LibraryManageScreen />;
    case 'records': return <RecordsScreen />;
    case 'recent': return <RecentScreen />;
    case 'reviews': return <ReviewsScreen />;
    case 'reviewWrite': return <ReviewWriteScreen />;
    case 'reviewComments': return <ReviewCommentsScreen />;
    case 'community': return <CommunityScreen route={route} />;
    case 'communityBoard': return <CommunityBoardScreen route={route} />;
    case 'post': return <PostScreen />;
    case 'writePost': return <WritePostScreen route={route} />;
    case 'commentCompose': return <CommentComposeScreen />;
    case 'postMenu': return <PostMenuScreen />;
    case 'report': return <ReportScreen />;
    case 'login': return <LoginScreen />;
    case 'signup': return <SignupScreen />;
    case 'my': return <MyScreen />;
    case 'purchaseHistory': return <PurchaseHistoryScreen />;
    case 'favorites': return <FavoritesScreen />;
    case 'account': return <AccountScreen />;
    case 'password': return <PasswordScreen />;
    case 'passwordRecovery': return <PasswordRecoveryScreen />;
    case 'withdraw': return <WithdrawScreen />;
    case 'readingSettings': return <ReadingSettingsScreen />;
    case 'share': return <ShareScreen />;
    case 'webFallback': return <FallbackScreen />;
    case 'events': return (
      <View style={s.page}>
        <Title>이벤트</Title>
        <EmptyState title="표시할 이벤트가 없습니다." />
      </View>
    );
    case 'notifications': return <NotificationsScreen />;
  }
}
// #endregion

// #region 공통 화면 틀
/**
 * 현재 화면 주위에 공통 헤더·분류 탭·하단 메뉴·패널을 배치합니다.
 *
 * @remarks
 * {@link useApp}의 바탕 화면과 패널을 각각 렌더링합니다.
 * 자체 헤더·스크롤·하단 도구가 있는 화면은 해당 화면의 배치를 그대로 사용합니다.
 * 홈과 커뮤니티는 분류 탭을 공유하고, 상세·계정·작성 화면은 시안의 개별 헤더를 사용합니다.
 * 홈·커뮤니티·검색·서재 헤더 오른쪽의 알림 버튼은 알림 화면으로 이동합니다.
 * 화면·분류·작품 식별자가 바뀌면 화면 키도 바뀌어 해당 화면의 임시 입력 상태가 초기화됩니다.
 *
 * @returns 안전 영역 안에 현재 화면과 탐색 도구를 배치한 앱 틀입니다.
 */
function Shell() {
  const app = useApp();
  const route = app.baseRoute;
  const ownHeader = ['reader', 'media', 'world', 'worldTerms', 'imageFull', 'webFallback'].includes(route.screen);
  const branded = route.screen === 'home' || route.screen === 'community';
  const showBottomNav = ['home', 'search', 'library', 'detail', 'records', 'recent', 'my', 'community', 'events', 'notifications'].includes(route.screen);
  const ownScroll = ['reader', 'media', 'world', 'worldTerms', 'imageFull', 'search', 'library', 'community', 'communityBoard', 'post', 'writePost', 'report', 'reviews', 'reviewWrite', 'reviewComments', 'login', 'signup', 'password', 'passwordRecovery'].includes(route.screen);
  const centeredTitle = ['signup', 'account', 'password', 'passwordRecovery', 'share', 'records', 'report', 'reviewWrite', 'reviewComments', 'writePost'].includes(route.screen);
  const hideTitle = route.screen === 'login' || route.screen === 'detail';
  const routeKey = [route.screen, route.kind, route.mode, route.boardId, route.postId, route.communityCreate, route.communityMine, route.workId, route.reviewId, route.chapterId, route.resumeRevision,
    route.resumePosition?.contentVersion, route.resumePosition?.contentHash, route.resumePosition?.offset,
    route.bookmarkPosition?.contentVersion, route.bookmarkPosition?.contentHash, route.bookmarkPosition?.offset,
    route.highlightPosition?.contentVersion, route.highlightPosition?.contentHash, route.highlightPosition?.offset].join(':');

  return (
    <SafeAreaView style={[styles.shell, route.screen === 'imageFull' && styles.darkShell]} edges={['top', 'bottom']}>
      <StatusBar style={route.screen === 'imageFull' ? 'light' : 'dark'} />
      {!ownHeader && (
        <View style={[styles.header, ['search', 'library', 'recent', 'my'].includes(route.screen) && styles.mainHeader, branded && styles.brandHeader, route.screen === 'detail' && styles.detailHeader]}>
          {branded ? (
            <Pressable accessibilityRole="button" accessibilityLabel="모북이 홈" style={s.row} onPress={() => app.navigate({ screen: 'home', kind: 'all' }, true)}>
              <Image source={require('./assets/brand/header.png')} style={styles.brand} />
              <Text style={styles.brandName}>모북이</Text>
            </Pressable>
          ) : (
            <View style={[s.row, s.grow, styles.headerStart]}>
              <IconButton icon="back" label="뒤로 가기" onPress={app.back} />
              {!hideTitle && !centeredTitle && <Text numberOfLines={1} style={[styles.headerTitle, s.grow, ['my', 'search', 'library'].includes(route.screen) && styles.mainTitle, route.screen === 'post' && styles.postTitle]}>{route.screen === 'communityBoard' ? route.boardTitle ?? titles[route.screen] : titles[route.screen]}</Text>}
            </View>
          )}
          {centeredTitle && <Text pointerEvents="none" numberOfLines={1} style={styles.centeredTitle}>{titles[route.screen]}</Text>}
          <View style={[s.row, styles.headerActions]}>
            {(branded || route.screen === 'search' || route.screen === 'library') && <IconButton icon="bell" label="알림" iconSize={26} style={styles.headerIconButton} onPress={() => app.navigate({ screen: 'notifications' })} />}
            {(branded || route.screen === 'search' || route.screen === 'library') && <IconButton icon="user" label="마이페이지" iconSize={26} style={styles.headerIconButton} onPress={() => app.navigate({ screen: 'my' })} />}
            {route.screen === 'my' && <View style={styles.roundHeaderAction}><IconButton icon="gear" label="계정 설정" onPress={() => app.navigate({ screen: 'account' })} /></View>}
            {route.screen === 'post' && <IconButton icon="more" label="게시글 메뉴" onPress={() => app.navigate({ screen: 'postMenu', postId: route.postId })} />}
            {route.screen === 'reviews' && route.workId && <Action label="리뷰 쓰기" compact style={styles.headerAction}
              onPress={() => app.navigate({ screen: 'reviewWrite', kind: route.kind, workId: route.workId, workTitle: route.workTitle,
                workAuthor: route.workAuthor, workImageUrl: route.workImageUrl })} />}
          </View>
        </View>
      )}
      {branded && (
        <View style={styles.categories}>
          {(['all', 'book', 'magazine', 'novel', 'community'] as const).map(kind => {
            const selected = kind === 'community' ? route.screen === 'community' : route.screen === 'home' && (route.kind ?? 'all') === kind;
            return (
            <Pressable
              key={kind}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => app.navigate(kind === 'community' ? { screen: 'community', mode: 'work' } : { screen: 'home', kind }, true)}
              style={styles.category}
            >
              <View style={[styles.categoryLabelWrap, selected && styles.categoryActive]}>
              <Text numberOfLines={1} style={[styles.categoryLabel, selected && styles.categoryLabelActive]}>
                {kind === 'all' ? '홈' : kind === 'community' ? '커뮤니티' : kindLabel(kind)}
              </Text>
              </View>
            </Pressable>
            );
          })}
        </View>
      )}
      <KeyboardAvoidingView style={styles.content}
        behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' && route.screen === 'writePost' ? 'height' : undefined}>
        {ownScroll ? (
          <Content key={routeKey} route={route} />
        ) : (
          <ScrollView key={routeKey} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
            <Content route={route} />
          </ScrollView>
        )}
      </KeyboardAvoidingView>
      {showBottomNav && (
        <View style={styles.bottomNav}>
          {([
            ['search', '검색', 'search'],
            ['events', '이벤트', 'gift'],
            ['home', '홈', 'home'],
            ['library', '서재', 'library'],
            ['recent', '최근 본', 'clock'],
          ] as const).map(([screen, label, icon]) => (
            <Pressable
              key={screen}
              accessibilityRole="tab"
              accessibilityLabel={label + ' 탭'}
              accessibilityState={{ selected: route.screen === screen }}
              onPress={() => app.navigate({ screen, ...(screen === 'home' ? { kind: 'all' as const } : {}) }, true)}
              style={styles.navItem}
            >
              <View style={[styles.navIcon, screen === 'home' && styles.homeIcon]}>
                <Icon name={icon} size={screen === 'home' ? 27 : 22} color={screen === 'home' ? '#fff' : route.screen === screen ? colors.green : '#625D50'} />
              </View>
              <Text style={[styles.navLabel, route.screen === screen && styles.selectedLabel]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Modal visible={!!app.overlay} transparent animationType="none" onRequestClose={app.back}>
        <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityRole="button" accessibilityLabel="패널 바깥에서 닫기" onPress={app.back} style={StyleSheet.absoluteFill} />
          <ModalPanel visible={!!app.overlay} animation="slide" style={styles.sheet}>
            <View style={styles.handleArea}><View style={styles.handle} /></View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {app.overlay && <Content key={app.overlay.screen} route={app.overlay} />}
            </ScrollView>
            <View style={[styles.closeArea, app.overlay?.screen === 'readingSettings' && { top: 8 }, app.overlay?.screen === 'commentCompose' && { top: 24 }, app.overlay?.screen === 'postMenu' && { top: 22 }]}><IconButton icon="close" label="패널 닫기" onPress={app.back} /></View>
          </ModalPanel>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}
// #endregion

// #region 앱 시작 처리
/** 최초 인증 결과와 기기에서 복원한 읽기 설정·서재 탭입니다. */
interface StartupState {
  /** 최초로 표시할 로그인 또는 홈 경로입니다. */
  route: Route;
  /** 기기 저장소에서 복원한 읽기 설정과 마지막 서재 탭입니다. */
  preferences: { reading: ReadingPreferences; libraryTab: LibraryTab };
  linkSequence: number;
}

function IncomingWorkLink({ initialSequence }: { initialSequence: number }) {
  const { target } = useWorkLink();
  const { navigate } = useApp();
  const handled = useRef(initialSequence);
  useEffect(() => {
    if (!target || target.sequence === handled.current) return;
    handled.current = target.sequence;
    navigate(target.workId ? { screen: 'detail', workId: target.workId } : { screen: 'linkError' }, true);
  }, [target, navigate]);
  return null;
}

/**
 * 기기 설정·읽기 글꼴과 로그인 상태를 확인한 뒤 앱 화면을 한 번 초기화합니다.
 * @returns 로딩·재시도 안내 또는 초기화된 앱 화면입니다.
 */
function AppStartup() {
  const link = useWorkLink();
  const { state: auth, client } = useMemberAuth();
  const [preferences, setPreferences] = useState<StartupState['preferences'] | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [startup, setStartup] = useState<StartupState | null>(null);

  useEffect(() => {
    let active = true;
    setPreferences(null);
    setSettingsError(null);
    Promise.all([loadReadingPreferences(AsyncStorage), loadLibraryTab(AsyncStorage),
      Font.loadAsync(readingFontNames.map(name => ({ fontFamily: readingFonts[name].family,
        fontDefinitions: [{ path: readingFontSources[name], weight: readingFonts[name].weight }] })))])
      .then(([reading, libraryTab]) => { if (active) setPreferences({ reading, libraryTab }); })
      .catch(() => {
        if (active) setSettingsError('앱 설정과 글꼴을 불러오지 못했습니다. 다시 시도해 주십시오.');
      });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (startup !== null || preferences === null || !link.ready) return;
    if (link.target && ['authenticated', 'anonymous'].includes(auth.status)) {
      setStartup({ route: link.target.workId ? { screen: 'detail', workId: link.target.workId } : { screen: 'linkError' },
        preferences, linkSequence: link.target.sequence });
      return;
    }
    if (auth.status === 'authenticated') {
      setStartup({ route: { screen: 'home', kind: 'all' }, preferences, linkSequence: 0 });
    } else if (auth.status === 'anonymous') {
      setStartup({ route: { screen: 'login' }, preferences, linkSequence: 0 });
    }
  }, [auth.status, preferences, startup, link]);

  if (startup !== null) {
    return <AppProvider initialRoute={startup.route} initialReadingPreferences={startup.preferences.reading}
      initialLibraryTab={startup.preferences.libraryTab}>
      <IncomingWorkLink initialSequence={startup.linkSequence} /><Shell />
    </AppProvider>;
  }
  if (settingsError !== null || auth.status === 'error') {
    return <View style={s.page}>
      <Text accessibilityRole="alert" style={s.error}>{settingsError ?? auth.error}</Text>
      <Action label="다시 확인" onPress={() => {
        setAttempt(value => value + 1);
        void client.refresh();
      }} />
    </View>;
  }
  return <LoadingScreens />;
}
// #endregion

// #region 루트 컴포넌트
/**
 * 안전 영역과 화면 이동 공급자를 포함한 앱의 루트 요소를 구성합니다.
 *
 * @remarks
 * 진입점에서 Expo에 등록됩니다. {@link AppProvider}를 통해 화면 이동 상태를 공유하며
 * 서버 선택 후 기기 설정과 로그인 상태를 확인하여 로그인 또는 홈에서 시작합니다.
 *
 * @returns 안전 영역 공급자와 화면 공급자로 감싼 앱 화면입니다.
 */
export default function App() {
  return (
    <SafeAreaProvider>
      <View style={styles.outer}>
        <WorkLinkProvider><ServerConnectionProvider><MemberAuthProvider><RecentWorksProvider><AppStartup /></RecentWorksProvider></MemberAuthProvider></ServerConnectionProvider></WorkLinkProvider>
      </View>
    </SafeAreaProvider>
  );
}
// #endregion

// #region 화면 스타일
/** 앱 바깥 배경, 공통 메뉴와 패널의 배치를 정의하는 스타일입니다. */
const styles = StyleSheet.create({
  outer: { flex: 1, backgroundColor: '#EDF1E8', alignItems: 'center' },
  shell: { width: '100%', maxWidth: 480, flex: 1, backgroundColor: '#fff', overflow: 'hidden' },
  darkShell: { backgroundColor: '#20372D' },
  content: { flex: 1, minHeight: 0 },
  scrollContent: { flexGrow: 1 },
  header: { height: 72, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fff' },
  mainHeader: { height: 60 },
  brandHeader: { height: 60, paddingLeft: 20 },
  detailHeader: { height: 56 },
  headerStart: { gap: 6 },
  headerTitle: { fontSize: 20, fontWeight: '700', color: colors.ink },
  mainTitle: { fontSize: 22 },
  postTitle: { fontSize: 18 },
  centeredTitle: { position: 'absolute', left: 60, right: 60, textAlign: 'center', fontSize: 20, fontWeight: '700', color: colors.ink },
  headerAction: { minHeight: 34, paddingVertical: 7, paddingHorizontal: 16 },
  headerActions: { gap: 4 },
  headerIconButton: { width: 48, height: 48, borderRadius: 24 },
  roundHeaderAction: { borderRadius: 22, backgroundColor: colors.pale },
  brand: { width: 32, height: 32 },
  brandName: { fontSize: 24, fontWeight: '700', color: colors.ink },
  categories: { height: 48, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, borderBottomWidth: 1, borderColor: colors.line },
  category: { flexGrow: 1, flexShrink: 0, alignItems: 'center' },
  categoryLabelWrap: { height: 47, paddingHorizontal: 8, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  categoryActive: { borderBottomColor: colors.green },
  categoryLabel: { color: colors.muted, fontSize: 14, fontWeight: '500' },
  categoryLabelActive: { color: colors.green, fontWeight: '700' },
  bottomNav: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'flex-end', borderTopWidth: 1, borderColor: colors.line, height: 73, backgroundColor: '#fff', paddingBottom: 9 },
  navItem: { alignItems: 'center', flex: 1, gap: 6 },
  navIcon: { width: 42, height: 33, alignItems: 'center', justifyContent: 'center' },
  homeIcon: { backgroundColor: colors.green, width: 62, height: 62, borderRadius: 31, marginTop: -30, borderWidth: 6, borderColor: '#fff' },
  navLabel: { color: '#625D50', fontSize: 10, fontWeight: '500' },
  selectedLabel: { color: colors.green, fontWeight: '700' },
  backdrop: { flex: 1, backgroundColor: 'rgba(12,29,19,.42)', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 480, maxHeight: '90%', borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: '#fff', paddingBottom: 20 },
  handleArea: { alignItems: 'center', paddingTop: 10 },
  handle: { width: 34, height: 4, borderRadius: 2, backgroundColor: '#D6DDCF' },
  closeArea: { position: 'absolute', right: 10, top: 18, borderRadius: 22, backgroundColor: colors.pale },
});
// #endregion
