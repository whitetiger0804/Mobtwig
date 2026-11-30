// #region 의존성 가져오기
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useMemberAuth } from './memberAuth';
import { accountErrors, withdrawMember, type AccountErrors } from './memberAccount';
import { PasswordChangeProblem, validatePasswordChange, type PasswordChangeFields, type PasswordChangeInput } from './memberPassword';
import { readPurchaseHistory, type PurchaseRecord } from './purchases';
import { useApiUrl } from './serverConnection';
import { buildSignupInput, SignupProblem, type SignupAcceptance, type SignupDocument, type SignupFields, type SignupForm } from './memberSignup';
import { useApp } from './appState';
import { readingFontNames, readingFonts } from './readingFonts';
import { EmptyState } from './EmptyState';
export { FavoriteWorksScreen as FavoritesScreen } from './WorkFollowScreens';
import { Action, colors, Icon, ModalPanel, s } from './ui';
// #endregion

// #region 계정 화면의 공통 입력과 메뉴
/**
 * 계정 시안의 아이콘 입력란과 비밀번호 표시 전환을 구성합니다.
 *
 * @param props - 입력 레이블, 현재 문자열과 화면 내부 변경 함수입니다.
 * @returns 레이블과 테두리 입력란을 포함한 요소입니다.
 */
function AccountField({ label, value, onChangeText, placeholder, password = false, tall = false, nickname = false, disabled = false, error }: {
  /** 입력란 위와 접근성 이름에 사용하는 레이블입니다. */
  label: string;
  /** 화면에서 입력 중인 문자열입니다. */
  value: string;
  /** 화면 내부 문자열을 변경하는 함수입니다. */
  onChangeText: (value: string) => void;
  /** 입력 전 안내 문구입니다. */
  placeholder: string;
  /** 비밀번호 가림과 표시 전환 버튼을 제공할지 지정합니다. */
  password?: boolean;
  /** 로그인 시안의 58 높이 입력란을 사용할지 지정합니다. */
  tall?: boolean;
  /** 닉네임 입력의 프로필 아이콘을 표시합니다. */
  nickname?: boolean;
  /** 제출 중 입력값을 고정합니다. */
  disabled?: boolean;
  /** 입력 아래에 표시할 오류입니다. */
  error?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={[s.label, styles.fieldLabel]}>{label}</Text>
      <View style={[styles.inputFrame, tall && styles.tallInput]}>
        <Icon name={password ? 'lock' : nickname ? 'user' : 'mail'} size={22} color={colors.muted} />
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          secureTextEntry={password && !visible}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!disabled}
          style={[s.text, styles.input]}
        />
        {password && (
          <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${visible ? '숨기기' : '표시'}`} onPress={() => setVisible(!visible)} style={styles.eyeButton}>
            <Icon name={visible ? 'eyeOff' : 'eye'} size={21} color={colors.muted} />
          </Pressable>
        )}
      </View>
      <SignupFieldError message={error} />
    </View>
  );
}

/**
 * 계정 화면의 원형 아이콘, 설명과 이동 화살표를 한 행에 배치합니다.
 *
 * @param props - 표시 문구, 아이콘과 화면 이동 동작입니다.
 * @returns 시안의 설정 메뉴 행입니다.
 */
function AccountMenu({ title, subtitle, icon, onPress, disabled = false, warm = false }: {
  /** 메뉴 이름입니다. */
  title: string;
  /** 메뉴 아래의 보조 설명입니다. */
  subtitle: string;
  /** 원형 배경 안에 표시할 아이콘 이름입니다. */
  icon: string;
  /** 메뉴를 눌렀을 때 실행할 화면 이동입니다. */
  onPress?: () => void;
  /** 서버 연동이 필요한 메뉴의 비활성 상태입니다. */
  disabled?: boolean;
  /** 구매 메뉴에 갈색 배색을 사용할지 지정합니다. */
  warm?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.menu}>
      <View style={[styles.menuIcon, warm && styles.warmIcon]}><Icon name={icon} size={23} color={warm ? colors.brown : '#417E9E'} /></View>
      <View style={styles.menuText}>
        <Text style={[s.subtitle, styles.menuTitle]}>{title}</Text>
        <Text style={[s.muted, styles.menuSubtitle]}>{subtitle}</Text>
      </View>
      <Icon name="next" size={18} color={colors.muted} />
    </Pressable>
  );
}
// #endregion

// #region 로그인과 회원가입
/**
 * 중앙 브랜드, 아이콘 입력란과 외부 로그인 버튼을 시안의 순서로 표시합니다.
 *
 * @remarks
 * 입력은 화면 메모리에만 두고 쿠키와 CSRF로 이메일 로그인을 확인합니다.
 * 비밀번호 찾기는 이메일 입력 화면으로 연결하며 외부 로그인은 아직 비활성 상태입니다.
 *
 * @returns 로그인 시안의 입력·동작·하단 가입 영역입니다.
 */
export function LoginScreen() {
  const app = useApp();
  const { state: auth, client } = useMemberAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [identity, setIdentity] = useState(app.baseRoute.registeredEmail ?? '');
  const [password, setPassword] = useState('');
  const mounted = useRef<typeof client | null>(null);
  useLayoutEffect(() => {
    mounted.current = client;
    return () => { mounted.current = null; };
  }, [client]);
  const submit = async () => {
    if (busy) return;
    if (!identity.trim() || !password) { setError('이메일과 비밀번호를 입력해 주십시오.'); return; }
    setBusy(true); setError('');
    try {
      await client.login(identity, password);
      if (mounted.current !== client) return;
      setPassword('');
      const reviewScreen = app.baseRoute.reviewReturnScreen;
      if (reviewScreen) {
        const reviewContext = { kind: app.baseRoute.kind, workId: app.baseRoute.workId, workTitle: app.baseRoute.workTitle,
          workAuthor: app.baseRoute.workAuthor, workImageUrl: app.baseRoute.workImageUrl };
        if (reviewScreen === 'reviewWrite' || reviewScreen === 'reviewComments') {
          app.navigate({ ...reviewContext, screen: 'reviews' }, true);
          app.navigate({ ...reviewContext, screen: reviewScreen, reviewId: app.baseRoute.reviewId });
        } else app.navigate({ ...reviewContext, screen: reviewScreen }, true);
      } else if (app.baseRoute.communityReturnScreen) {
        const { communityReturnScreen, ...destination } = app.baseRoute;
        app.navigate(communityReturnScreen === 'community' ? { ...destination, screen: 'community' }
          : { screen: 'community', mode: destination.mode }, true);
        if (communityReturnScreen !== 'community') app.navigate({ ...destination, screen: communityReturnScreen });
      } else app.navigate({ screen: 'home', kind: 'all' }, true);
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : '로그인하지 못했습니다.'); }
    finally { setBusy(false); }
  };
  return (
    <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={[styles.authPage, styles.loginPage]}>
      <View style={styles.loginBrand}>
        <Image source={require('../assets/brand/header.png')} style={styles.loginLogo} />
        <Text style={[s.title, styles.brandName]}>모북이</Text>
      </View>
      {app.baseRoute.passwordChanged && <Text accessibilityRole="alert" style={s.text}>비밀번호가 변경되어 모든 기기에서 로그아웃했습니다. 새 비밀번호로 로그인해 주세요.</Text>}
      <AccountField label="이메일" value={identity} onChangeText={setIdentity} placeholder="로그인 이메일" tall />
      <View style={styles.loginPassword}><AccountField label="비밀번호" value={password} onChangeText={setPassword} placeholder="비밀번호" password tall /></View>
      <View style={styles.loginSubmit}><Action label={busy ? '로그인 중…' : '로그인'} disabled={busy || auth.status === 'checking'} onPress={() => void submit()} style={styles.authButton} /></View>
      {!!(error || auth.error) && <Text accessibilityRole="alert" style={s.error}>{error || auth.error}</Text>}
      <View style={styles.orRow}><View style={styles.divider} /><Text style={[s.muted, styles.orText]}>또는</Text><View style={styles.divider} /></View>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={[styles.socialButton, styles.googleButton]}>
        <Text style={[s.subtitle, styles.googleMark]}>G</Text><Text style={[s.text, styles.socialLabel]}>Google 계정으로 로그인</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={[styles.socialButton, styles.kakaoButton]}>
        <Icon name="comment" color="#1D2520" size={26} /><Text style={[s.text, styles.socialLabel, styles.kakaoLabel]}>카카오 계정으로 로그인</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => app.navigate({ screen: 'passwordRecovery', registeredEmail: identity })} style={styles.recovery}><Text style={[s.text, styles.smallText]}>비밀번호를 잊으셨나요?</Text></Pressable>
      <View style={[styles.authFooter, styles.loginFooter]}>
        <Text style={[s.text, styles.smallText]}>계정이 없으신가요?</Text>
        <Pressable accessibilityRole="button" onPress={() => app.navigate({ screen: 'signup' })}><Text style={[s.text, styles.textLink]}>가입하기</Text></Pressable>
      </View>
    </ScrollView>
  );
}

/**
 * 회원 입력과 현재 필수 문서 동의를 받아 가입 요청을 제출합니다.
 *
 * @remarks
 * 문서 원문은 서버에서 읽으며 가입 성공 후 이메일을 채운 로그인 화면으로 이동합니다.
 *
 * @returns 회원가입 시안의 입력과 선택 요소입니다.
 */
export function SignupScreen() {
  const app = useApp();
  const { client } = useMemberAuth();
  const [form, setForm] = useState<SignupForm>({ email: '', nickname: '', password: '', passwordConfirmation: '' });
  const [errors, setErrors] = useState<SignupFields>({});
  const [documents, setDocuments] = useState<SignupDocument[]>([]);
  const [accepted, setAccepted] = useState<SignupAcceptance>({});
  const [openDocument, setOpenDocument] = useState<SignupDocument | null>(null);
  const [documentError, setDocumentError] = useState('');
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const submitting = useRef(false);

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setDocumentError('');
    setDocuments([]);
    setAccepted({});
    setOpenDocument(null);
    setStale(false);
    setErrors(previous => ({ ...previous, terms: undefined, privacy: undefined }));
    try {
      const current = await client.signupDocuments();
      if (mounted.current) setDocuments(current);
    } catch (failure) {
      if (mounted.current) setDocumentError(failure instanceof Error ? failure.message : '가입 문서를 불러오지 못했습니다.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    void loadDocuments();
    return () => { mounted.current = false; };
  }, [loadDocuments]);

  const update = (field: keyof SignupForm, value: string) => {
    setForm(previous => ({ ...previous, [field]: value }));
    setErrors(previous => ({ ...previous, [field]: undefined }));
  };

  const submit = async () => {
    if (submitting.current || stale || loading || documents.length !== 2) return;
    submitting.current = true;
    setBusy(true);
    setErrors({});
    try {
      const created = await client.signup(buildSignupInput(form, documents, accepted));
      if (mounted.current) app.navigate({ screen: 'login', registeredEmail: created.email }, true);
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof SignupProblem) {
        setErrors(Object.keys(failure.fields).length ? failure.fields : { request: failure.message });
        if (failure.status === 409 && (failure.fields.terms || failure.fields.privacy)) {
          setStale(true);
          setAccepted({});
        }
      } else {
        setErrors({ request: '가입 완료를 확인하지 못했습니다. 다시 시도해 주세요.' });
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={[styles.authPage, styles.signupPage]}>
      <View style={styles.signupIntro}>
        <View style={styles.introText}><Text style={[s.title, styles.introTitle]}>모북이 계정 만들기</Text><Text style={[s.muted, styles.introDescription]}>로그인에 사용할 정보를 입력해 주세요.</Text></View>
        <Image source={require('../assets/brand/header.png')} style={styles.signupLogo} />
      </View>
      <AccountField label="이메일" value={form.email} onChangeText={value => update('email', value)} placeholder="로그인에 사용할 이메일" disabled={busy} error={errors.email} />
      <View style={styles.signupPassword}>
        <AccountField label="닉네임" value={form.nickname} onChangeText={value => update('nickname', value)} placeholder="앱에서 표시할 닉네임" nickname disabled={busy} error={errors.nickname} />
      </View>
      <View style={styles.signupPassword}>
        <AccountField label="비밀번호" value={form.password} onChangeText={value => update('password', value)} placeholder="비밀번호 입력" password disabled={busy} error={errors.password} />
        <Text style={[s.muted, styles.fieldHint]}>영문·숫자를 포함해 8자 이상 입력해 주세요.</Text>
      </View>
      <View style={styles.signupConfirmation}>
        <AccountField label="비밀번호 확인" value={form.passwordConfirmation} onChangeText={value => update('passwordConfirmation', value)} placeholder="비밀번호를 한 번 더 입력" password disabled={busy} error={errors.passwordConfirmation} />
      </View>
      <View style={styles.agreements}>
        {loading && <Text accessibilityLiveRegion="polite" style={s.muted}>가입 문서를 불러오는 중입니다.</Text>}
        <SignupFieldError message={documentError} />
        {documents.map(document => {
          const field = document.kind === 'TERMS' ? 'terms' : 'privacy';
          const label = document.kind === 'TERMS' ? '이용약관' : '개인정보 수집·이용 동의';
          const checked = accepted[document.kind] === document;
          return <View key={document.kind}>
            <View style={styles.agreementRow}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled: busy || stale }} disabled={busy || stale}
                onPress={() => {
                  setAccepted(previous => ({ ...previous, [document.kind]: checked ? undefined : document }));
                  setErrors(previous => ({ ...previous, [field]: undefined }));
                }} style={styles.agreementCheck}>
                <View style={[styles.checkbox, checked && styles.checkboxChecked]}>{checked && <Icon name="check" color="#FFFFFF" size={16} />}</View>
                <Text style={[s.text, styles.agreementText]}>{label} (필수)</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={label + ' 내용 보기'} disabled={stale}
                onPress={() => setOpenDocument(document)} hitSlop={6}>
                <Text style={[s.text, styles.textLink]}>내용 보기</Text>
              </Pressable>
            </View>
            <SignupFieldError message={errors[field]} />
          </View>;
        })}
        {!!(documentError || stale) && <Action label="가입 문서 다시 불러오기" tone="secondary" onPress={() => void loadDocuments()} />}
      </View>
      <SignupFieldError message={errors.request} />
      <View style={styles.signupSubmit}>
        <Action label={busy ? '가입 중…' : '가입하기'} disabled={busy || loading || stale || documents.length !== 2}
          onPress={() => void submit()} style={styles.authButton} />
      </View>
      <View style={styles.authFooter}><Text style={[s.text, styles.smallText]}>이미 계정이 있으신가요?</Text><Pressable accessibilityRole="button" onPress={() => app.navigate({ screen: 'login' })}><Text style={[s.text, styles.textLink]}>로그인</Text></Pressable></View>
      {openDocument && <Modal visible transparent animationType="none" onRequestClose={() => setOpenDocument(null)}>
        <View style={styles.policyBackdrop}>
          <ModalPanel visible style={styles.policyCard}>
            <Text accessibilityRole="header" style={s.subtitle}>{openDocument.title}</Text>
            <Text style={s.muted}>문서 버전 {openDocument.version}</Text>
            <ScrollView style={styles.policyScroll}>
              <Text selectable style={[s.text, styles.policyBody]}>{openDocument.body}</Text>
            </ScrollView>
            <Action label="닫기" onPress={() => setOpenDocument(null)} />
          </ModalPanel>
        </View>
      </Modal>}
    </ScrollView>
  );
}

/** 필드에 해당하는 오류를 입력 바로 아래에 표시합니다. */
function SignupFieldError({ message }: { message?: string }) {
  return message ? <Text accessibilityRole="alert" style={s.error}>{message}</Text> : null;
}
// #endregion

// #region 마이페이지와 계정 관리
/**
 * 회원 영역, 세 열의 개인 메뉴, 내 작품 카드와 설정 메뉴를 표시합니다.
 *
 * @remarks
 * 회원 이름은 서버 세션에서 읽고 미연동 작품은 {@link EmptyState}로 표시합니다.
 * 개인 메뉴는 집계되지 않은 숫자 대신 아이콘과 이름을 표시합니다.
 * 내 작품 영역에는 고정된 표지 자리나 작품 개수를 만들지 않습니다.
 * 서재·즐겨찾기·독서 기록·읽기 설정·구매 내역 화면 이동을 제공합니다. 작품 관리와
 * 즐겨찾기 데이터 조회는 수행하지 않습니다.
 *
 * @returns 회원 정보·개인 메뉴·작품·설정 영역입니다.
 */
export function MyScreen() {
  const app = useApp();
  const { state, client } = useMemberAuth();
  useEffect(() => { void client.refresh(); }, [client]);
  if (!state.member) return <View style={s.page}><Text style={s.muted}>{state.status === 'checking' ? '로그인 상태 확인 중…' : state.error ?? '로그인이 필요합니다.'}</Text><Action label="로그인" onPress={() => app.navigate({ screen: 'login' })} /><Action label="다시 확인" onPress={() => void client.refresh()} /></View>;
  return (
    <View style={styles.myPage}>
      <View style={styles.profileRow}>
        <View style={styles.avatar}><Image source={require('../assets/brand/header.png')} style={styles.avatarLogo} /></View>
        <View style={styles.profileText}><Text style={s.subtitle}>{state.member.nickname}</Text></View>
      </View>
      <View style={styles.stats}>
        <Pressable accessibilityRole="button" onPress={() => app.navigate({ screen: 'library' })} style={styles.stat}><Icon name="library" size={22} color={colors.green} /><Text style={[s.text, styles.statLabel]}>내 서재</Text></Pressable>
        <View style={styles.statDivider} />
        <Pressable accessibilityRole="button" onPress={() => app.navigate({ screen: 'favorites' })} style={styles.stat}><Icon name="heart" size={22} color={colors.green} /><Text style={[s.text, styles.statLabel]}>즐겨찾기</Text></Pressable>
        <View style={styles.statDivider} />
        <Pressable accessibilityRole="button" onPress={() => app.navigate({ screen: 'records' })} style={styles.stat}><Icon name="bookmark" size={22} color={colors.green} /><Text style={[s.text, styles.statLabel]}>독서 기록</Text></Pressable>
      </View>
      <View style={styles.ownedHeading}><Text style={[s.subtitle, styles.sectionTitle]}>내 작품</Text><Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={styles.manage}><Text style={[s.text, styles.manageText]}>관리하기</Text></Pressable></View>
      <View style={styles.ownedCard}><EmptyState compact title="표시할 내 작품이 없습니다." style={styles.ownedInfo} /></View>
      <View style={styles.myMenus}>
        <AccountMenu title="읽기 설정" subtitle="글꼴 · 글자 크기 · 배경 · 읽기 효과" icon="book" onPress={() => app.navigate({ screen: 'readingSettings' })} />
        <View style={styles.menuDivider} />
        <AccountMenu title="구매 내역" subtitle="구매한 작품과 결제 내역" icon="receipt" warm onPress={() => app.navigate({ screen: 'purchaseHistory' })} />
      </View>
    </View>
  );
}

/**
 * 현재 회원의 구매 당시 작품·회차·가격과 구매 일시를 표시합니다.
 *
 * @remarks
 * 응답은 현재 서버와 회원 세대에만 표시하며 상세 화면 또는 구매한 회차로 이동합니다.
 * 조회 실패를 빈 구매 목록으로 처리하지 않습니다.
 *
 * @returns 로그인 안내, 조회 상태 또는 구매 목록입니다.
 */
export function PurchaseHistoryScreen() {
  const app = useApp();
  const apiUrl = useApiUrl();
  const { state: auth, client } = useMemberAuth();
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState<{
    client: typeof client;
    generation: number;
    attempt: number;
    items: PurchaseRecord[] | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    let active = true;
    const owner = { client, generation: auth.generation, attempt };
    const current = () => {
      const state = client.getSnapshot();
      return active && state.status === 'authenticated' && state.generation === owner.generation;
    };
    readPurchaseHistory(client).then(items => {
      if (current()) setHistory({ ...owner, items, error: null });
    }).catch((reason: unknown) => {
      if (current()) setHistory({ ...owner, items: null,
        error: reason instanceof Error ? reason.message : '구매 내역을 불러오지 못했습니다.' });
    });
    return () => { active = false; };
  }, [client, auth.status, auth.generation, attempt]);

  const visible = history?.client === client && history.generation === auth.generation
    && history.attempt === attempt ? history : null;

  return (
    <View style={s.page}>
      {auth.status === 'checking' ? <ActivityIndicator accessibilityLabel="로그인 확인 중" color={colors.green} />
        : auth.status === 'error' ? <>
          <EmptyState title="로그인 상태를 확인하지 못했습니다." description={auth.error ?? undefined} />
          <Action label="로그인 상태 다시 확인" onPress={() => { void client.refresh(); }} />
        </> : auth.status !== 'authenticated' ? <>
          <EmptyState title="구매 내역을 보려면 로그인해 주십시오." />
          <Action label="로그인" onPress={() => app.navigate({ screen: 'login' })} />
        </> : visible?.error ? <>
          <EmptyState title="구매 내역을 불러오지 못했습니다." description={visible.error} />
          <Action label="다시 불러오기" onPress={() => setAttempt(value => value + 1)} />
        </> : visible?.items === null || !visible ? <ActivityIndicator accessibilityLabel="구매 내역 불러오는 중" color={colors.green} />
          : visible.items.length === 0 ? <EmptyState title="구매 내역이 없습니다." description="구매한 작품은 이곳에서 확인할 수 있습니다." />
            : <View style={styles.purchaseList}>
              {visible.items.map(purchase => <View key={purchase.purchaseId} testID={'purchase-' + purchase.purchaseId}
                style={[styles.ownedCard, styles.purchaseItem]}>
                <View style={styles.purchaseSummary}>
                  <Image accessibilityLabel={purchase.title + ' 표지'} source={{ uri: new URL(purchase.imageUrl, apiUrl + '/').href }}
                    resizeMode="contain" style={styles.purchaseCover} />
                  <View style={styles.menuText}>
                    <Text style={s.subtitle}>{purchase.title}</Text>
                    {purchase.chapterTitle !== null && <Text style={s.text}>{purchase.chapterTitle}</Text>}
                    <Text style={s.text}>{purchase.price.toLocaleString('ko-KR') + '원 · 구매'}</Text>
                    <Text style={s.muted}>{'구매 일시: ' + new Date(purchase.purchasedAt).toLocaleString('ko-KR')}</Text>
                  </View>
                </View>
                <View style={styles.purchaseActions}>
                  <Action compact tone="secondary" label="작품 상세" onPress={() => app.navigate({ screen: 'detail', workId: purchase.workId, kind: purchase.kind })} />
                  {purchase.chapterId !== null && <Action compact label="회차 읽기" onPress={() => app.navigate({
                    screen: 'reader', workId: purchase.workId, kind: purchase.kind, chapterId: purchase.chapterId!,
                  })} />}
                </View>
              </View>)}
            </View>}
      <Action label="작품 둘러보기" onPress={() => app.navigate({ screen: 'home', kind: 'all' }, true)} />
    </View>
  );
}

/**
 * 회원 카드, 계정 정보 표와 비밀번호·탈퇴·로그아웃 메뉴를 표시합니다.
 *
 * @remarks
 * 이름·회원 번호·이메일·가입일은 현재 서버 세션에서 읽습니다.
 *
 * @returns 계정 설정 시안의 카드·정보 행·하단 동작입니다.
 */
export function AccountScreen() {
  const app = useApp();
  const { state, client } = useMemberAuth();
  useEffect(() => { void client.refresh(); }, [client]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pendingLogout = useRef<object | null>(null);
  useLayoutEffect(() => {
    setBusy(false); setError('');
    return () => { pendingLogout.current = null; };
  }, [client]);
  const logout = async () => {
    if (pendingLogout.current) return;
    const operation = {};
    pendingLogout.current = operation;
    const current = () => pendingLogout.current === operation;
    setBusy(true); setError('');
    try { await client.logout(); if (current()) app.navigate({ screen: 'login' }, true); }
    catch { if (current()) setError('로그아웃 완료를 확인하지 못했습니다. 다시 시도해 주십시오.'); }
    finally { if (current()) { pendingLogout.current = null; setBusy(false); } }
  };
  if (!state.member) return <View style={s.page}><Text accessibilityRole="alert" style={s.muted}>{error || state.error || '로그인이 필요합니다.'}</Text><Action label="로그인" onPress={() => app.navigate({ screen: 'login' })} /><Action label="로그아웃 다시 시도" disabled={busy} onPress={() => void logout()} /></View>;
  return (
    <View style={styles.accountPage}>
      <View style={styles.accountCard}>
        <View style={styles.profileRow}><View style={[styles.avatar, styles.accountAvatar]}><Image source={require('../assets/brand/header.png')} style={styles.avatarLogo} /></View><View style={styles.profileText}><Text style={s.subtitle}>{state.member.nickname}</Text></View></View>
        <View style={styles.accountDivider} />
        <View style={styles.accountIdRow}><Text style={[s.muted, styles.accountIdLabel]}>회원 번호</Text><Text style={s.text}>{state.member.id}</Text></View>
      </View>
      <Text style={[s.subtitle, styles.accountSection]}>계정 정보</Text>
      <View style={styles.infoRow}><Text style={[s.text, styles.infoLabel]}>이메일</Text><Text style={s.text}>{state.member.email}</Text></View>
      <View style={styles.infoRow}><Text style={[s.text, styles.infoLabel]}>가입일</Text><Text style={s.text}>{state.member.createdAt.slice(0, 10)}</Text></View>
      <View style={styles.passwordMenu}><AccountMenu title="비밀번호 변경" subtitle="새 비밀번호로 변경합니다." icon="lock" onPress={() => app.navigate({ screen: 'password' })} /><View style={styles.menuDivider} /></View>
      <Pressable accessibilityRole="button" onPress={() => app.navigate({ screen: 'withdraw' })} style={styles.withdrawLink}><Text style={[s.text, styles.withdrawLabel]}>회원 탈퇴</Text><Icon name="next" size={18} color={colors.brown} /></Pressable>
      <View style={styles.logoutArea}><Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void logout()} style={styles.logout}><Text style={[s.text, styles.logoutText]}>로그아웃</Text><Icon name="logout" size={22} /></Pressable></View>
    </View>
  );
}

/**
 * 새 비밀번호 안내, 세 개의 가림 입력과 하단 변경 버튼을 표시합니다.
 *
 * @remarks
 * 입력은 화면 메모리에만 두고 서버 변경을 확인한 뒤 이메일을 채운 로그인 화면으로 이동합니다.
 *
 * @returns 비밀번호 변경 시안의 입력과 고정 하단 동작 영역입니다.
 */
export function PasswordScreen() {
  const app = useApp();
  const { state: auth, client } = useMemberAuth();
  const [form, setForm] = useState<PasswordChangeInput>({ currentPassword: '', newPassword: '', newPasswordConfirmation: '' });
  const [errors, setErrors] = useState<PasswordChangeFields>({});
  const [busy, setBusy] = useState(false);
  const pending = useRef<object | null>(null);
  useLayoutEffect(() => {
    setForm({ currentPassword: '', newPassword: '', newPasswordConfirmation: '' }); setErrors({}); setBusy(false);
    return () => { pending.current = null; };
  }, [client]);
  const update = (field: keyof PasswordChangeInput, value: string) => {
    setForm(previous => ({ ...previous, [field]: value }));
    setErrors(previous => ({ ...previous, [field]: undefined, request: undefined }));
  };
  const submit = async () => {
    if (pending.current) return;
    const operation = {}; pending.current = operation;
    const current = () => pending.current === operation;
    setBusy(true); setErrors({});
    try {
      await client.changePassword(validatePasswordChange(form));
      if (!current()) return;
      setForm({ currentPassword: '', newPassword: '', newPasswordConfirmation: '' });
      pending.current = null; setBusy(false);
      // AppProvider가 인증 세대와 성공 결과를 함께 반영해 개인 화면 스택을 교체합니다.
    } catch (failure) {
      if (!current()) return;
      setErrors(failure instanceof PasswordChangeProblem ? failure.fields
        : { request: failure instanceof Error ? failure.message : '비밀번호를 변경하지 못했습니다.' });
      if (!client.getSnapshot().member) {
        setForm({ currentPassword: '', newPassword: '', newPasswordConfirmation: '' });
      }
    } finally { if (current()) { pending.current = null; setBusy(false); } }
  };
  if (!auth.member) return <View style={s.page}><Text accessibilityRole="alert" style={s.error}>{errors.request || auth.error || '로그인이 필요합니다.'}</Text><Action label="로그인" onPress={() => app.navigate({ screen: 'login' }, true)} /></View>;
  return (
    <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={[styles.authPage, styles.passwordPage]}>
      <Text style={[s.title, styles.introTitle]}>새 비밀번호 설정</Text>
      <Text style={[s.muted, styles.passwordIntro]}>계정을 보호할 비밀번호를 입력해 주세요.</Text>
      <AccountField label="현재 비밀번호" value={form.currentPassword} onChangeText={value => update('currentPassword', value)} placeholder="현재 비밀번호 입력" password disabled={busy} error={errors.currentPassword} />
      <View style={styles.passwordGap}><AccountField label="새 비밀번호" value={form.newPassword} onChangeText={value => update('newPassword', value)} placeholder="영문·숫자 포함 8자 이상" password disabled={busy} error={errors.newPassword} /></View>
      <View style={styles.passwordGap}><AccountField label="새 비밀번호 확인" value={form.newPasswordConfirmation} onChangeText={value => update('newPasswordConfirmation', value)} placeholder="새 비밀번호 다시 입력" password disabled={busy} error={errors.newPasswordConfirmation} /></View>
      <Text style={[s.muted, styles.passwordHint]}>변경하면 모든 기기에서 로그아웃됩니다. 새 비밀번호로 다시 로그인해 주세요.</Text>
      {!!errors.request && <Text accessibilityRole="alert" style={s.error}>{errors.request}</Text>}
      <View style={styles.passwordSubmit}><Action label={busy ? '변경 중…' : '비밀번호 변경'} disabled={busy} onPress={() => void submit()} style={styles.authButton} /></View>
    </ScrollView>
  );
}

/** 이메일과 새 비밀번호를 받아 변경한 뒤 이메일을 채운 로그인 화면으로 이동합니다. */
export function PasswordRecoveryScreen() {
  const app = useApp();
  const { client } = useMemberAuth();
  const [email, setEmail] = useState(app.baseRoute.registeredEmail ?? '');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<AccountErrors>({});
  const pending = useRef<object | null>(null);
  useLayoutEffect(() => {
    setPassword(''); setConfirmation(''); setBusy(false); setErrors({});
    return () => { pending.current = null; };
  }, [client]);
  const submit = async () => {
    if (pending.current) return;
    const operation = {}; pending.current = operation;
    const current = () => pending.current === operation;
    setBusy(true); setErrors({});
    try {
      await client.resetPassword(email, password, confirmation);
      if (current()) {
        pending.current = null; setBusy(false);
        app.navigate({ screen: 'login', registeredEmail: email.trim().toLowerCase() }, true);
      }
      client.completeAccountChange();
    } catch (failure) { if (current()) setErrors(accountErrors(failure)); }
    finally { if (current()) { pending.current = null; setBusy(false); } }
  };
  return <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={[styles.authPage, styles.passwordPage]}>
    <AccountField label="이메일" value={email} onChangeText={setEmail} placeholder="가입한 이메일" disabled={busy} error={errors.email} />
    <View style={styles.passwordGap}><AccountField label="새 비밀번호" value={password} onChangeText={setPassword} placeholder="영문·숫자 포함 8자 이상" password disabled={busy} error={errors.password} /></View>
    <View style={styles.passwordGap}><AccountField label="새 비밀번호 확인" value={confirmation} onChangeText={setConfirmation} placeholder="새 비밀번호 다시 입력" password disabled={busy} error={errors.passwordConfirmation} /></View>
    <SignupFieldError message={errors.request} />
    <View style={styles.passwordSubmit}><Action label="비밀번호 변경" disabled={busy} onPress={() => void submit()} style={styles.authButton} /></View>
  </ScrollView>;
}

/**
 * 경고 아이콘, 탈퇴 안내와 계속 이용하기·탈퇴하기 동작을 표시합니다.
 *
 * @remarks
 * 현재 비밀번호로 본인 계정의 탈퇴를 확인하고 완료 후 로그인 화면으로 이동합니다.
 *
 * @returns 탈퇴 확인 시안의 하단 패널 내용입니다.
 */
export function WithdrawScreen() {
  const app = useApp();
  const { client } = useMemberAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<AccountErrors>({});
  const pending = useRef<object | null>(null);
  useLayoutEffect(() => {
    setPassword(''); setBusy(false); setErrors({});
    return () => { pending.current = null; };
  }, [client]);
  const submit = async () => {
    if (pending.current) return;
    const operation = {}; pending.current = operation;
    const current = () => pending.current === operation;
    setBusy(true); setErrors({});
    try {
      await withdrawMember(client, password);
      if (current()) {
        pending.current = null; setBusy(false);
        app.navigate({ screen: 'login' }, true);
      }
      client.completeAccountChange();
    } catch (failure) { if (current()) setErrors(accountErrors(failure)); }
    finally { if (current()) { pending.current = null; setBusy(false); } }
  };
  return (
    <View style={styles.withdrawPage}>
      <View style={styles.warning}><Icon name="warning" size={24} color={colors.brown} /></View>
      <Text style={[s.title, styles.withdrawTitle]}>모북이를 탈퇴하시겠습니까?</Text>
      <Text style={[s.text, styles.withdrawDescription]}>계정과 저장한 독서 기록이 삭제됩니다.{'\n'}탈퇴 후에는 복구할 수 없습니다.</Text>
      <Text style={[s.muted, styles.withdrawHint]}>계속 읽고 싶은 작품이 있다면 한 번 더 확인해 주세요.</Text>
      <View style={styles.withdrawField}><AccountField label="현재 비밀번호" value={password} onChangeText={setPassword} placeholder="현재 비밀번호 입력" password disabled={busy} error={errors.currentPassword} /></View>
      <SignupFieldError message={errors.request} />
      <Action label="계속 이용하기" disabled={busy} onPress={app.back} style={styles.authButton} />
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void submit()} style={styles.withdrawAction}><Text style={[s.text, styles.withdrawLabel]}>탈퇴하기</Text></Pressable>
    </View>
  );
}
// #endregion

// #region 읽기 설정
/**
 * 테마 미리보기, 글꼴 타일, 글자 크기와 읽기 효과 선택을 표시합니다.
 *
 * @remarks
 * 테마·글꼴 계열·글자 크기·읽기 방식은 현재 기기에 저장하여 다음 실행에도 적용합니다.
 * 서버 계정 설정과 동기화하지 않으며, 페이지 전환 애니메이션과 효과음은 지원 전까지 비활성화합니다.
 *
 * @returns 읽기 설정 시안의 미리보기와 선택 도구입니다.
 */
export function ReadingSettingsScreen() {
  const app = useApp();
  const [theme, setTheme] = useState(app.readingPreferences.theme);
  const [font, setFont] = useState(app.readingPreferences.font);
  const [size, setSize] = useState(app.readingPreferences.size);
  const [mode, setMode] = useState(app.readingPreferences.mode);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const settingsMounted = useRef(true);
  useEffect(() => {
    settingsMounted.current = true;
    return () => { settingsMounted.current = false; };
  }, []);
  /** 기기 저장에 성공한 뒤 설정 패널을 닫습니다. */
  const apply = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await app.setReadingPreferences({ theme, font, size, mode });
      if (settingsMounted.current) app.back();
    } catch {
      if (settingsMounted.current) setSaveError('읽기 설정을 저장하지 못했습니다. 다시 적용해 주십시오.');
    } finally {
      if (settingsMounted.current) setSaving(false);
    }
  };
  const animation = false;
  const sound = false;
  return (
    <View style={styles.settingsPage}>
      <Text style={[s.title, styles.settingsTitle]}>읽기 설정</Text>
      <Text style={[s.label, styles.settingsLabel]}>화면 테마</Text>
      <View style={styles.themeRow}>
        {([['크림', '#F7F1E4'], ['연노랑', '#FFF3C7'], ['연회색', '#ECEEF1'], ['다크', '#233B2F']] as const).map(([label, background]) => (
          <Pressable key={label} accessibilityRole="radio" accessibilityState={{ checked: theme === label }} accessibilityLabel={label + ' 테마'} onPress={() => setTheme(label)} style={styles.themeItem}>
            <View style={[styles.themePreview, { backgroundColor: background }, theme === label && styles.selectedBorder]}><Text style={[s.text, styles.previewLetter, { fontFamily: readingFonts[font].family }, label === '다크' && styles.lightText]}>가</Text>{theme === label && <View style={styles.themeCheck}><Icon name="check" size={11} color="#FFFFFF" /></View>}</View>
            <Text style={[s.muted, styles.themeLabel, theme === label && styles.selectedText]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[s.label, styles.settingsLabel]}>글꼴</Text>
      <View style={styles.fontGrid}>
        {readingFontNames.map(name => (
          <Pressable key={name} accessibilityRole="radio" accessibilityState={{ checked: font === name }} onPress={() => setFont(name)} style={[styles.fontTile, font === name && styles.selectedBorder]}>
            <Text style={[s.text, styles.fontPreview, { fontFamily: readingFonts[name].family }, font === name && styles.selectedText]}>가</Text><Text numberOfLines={1} style={[s.text, styles.fontLabel, font === name && styles.selectedText]}>{readingFonts[name].label}</Text>{font === name && <Icon name="check" size={14} color={colors.green} />}
          </Pressable>
        ))}
      </View>
      <Text style={[s.label, styles.settingsLabel]}>글자 크기</Text>
      <View style={styles.sizeRow}>{[13, 15, 17, 19, 21].map((fontSize, index) => <Pressable key={fontSize} accessibilityRole="radio" accessibilityLabel={`글자 크기 ${index + 1}단계`} accessibilityState={{ checked: size === index }} onPress={() => setSize(index)} style={[styles.sizeOption, size === index && styles.sizeSelected]}><Text style={[s.text, { fontSize, fontFamily: readingFonts[font].family }, size === index && styles.selectedText]}>가</Text></Pressable>)}</View>
      <View style={styles.settingRow}><Text numberOfLines={1} style={[s.text, styles.settingName]}>읽기 방식</Text><View accessibilityRole="radiogroup" accessibilityLabel="읽기 방식" style={styles.modeRow}>{(['스크롤', '책장'] as const).map(label => <Pressable key={label} accessibilityRole="radio" accessibilityLabel={label + ' 읽기 방식'} accessibilityState={{ checked: mode === label }} onPress={() => setMode(label)} style={[styles.modeOption, mode === label && styles.modeSelected]}><Text numberOfLines={1} style={[s.text, styles.modeLabel, mode === label && styles.lightText]}>{label}</Text></Pressable>)}</View></View>
      <View style={styles.settingRow}><Text numberOfLines={1} style={[s.text, styles.settingName, styles.unsupportedSetting]}>페이지 전환 애니메이션</Text><Switch disabled accessibilityLabel="페이지 전환 애니메이션" accessibilityState={{ disabled: true }} value={animation} trackColor={{ false: '#E3E8DC', true: colors.green }} thumbColor="#FFFFFF" /></View>
      <View style={styles.settingRow}><Text numberOfLines={1} style={[s.text, styles.settingName, styles.unsupportedSetting]}>페이지 전환 효과음</Text><Switch disabled accessibilityLabel="페이지 전환 효과음" accessibilityState={{ disabled: true }} value={sound} trackColor={{ false: '#E3E8DC', true: colors.green }} thumbColor="#FFFFFF" /></View>
      {!!saveError && <Text accessibilityRole="alert" style={s.error}>{saveError}</Text>}
      <Action label={saving ? '저장 중…' : '적용'} disabled={saving} onPress={() => void apply()} style={styles.applyButton} />
    </View>
  );
}
// #endregion

// #region 계정과 읽기 설정 스타일
/** 계정 입력·메뉴·미리보기의 시안 배치와 색상을 정의합니다. */
const styles = StyleSheet.create({
  authPage: { flexGrow: 1, paddingHorizontal: 24, paddingBottom: 16, backgroundColor: '#FFFFFF' },
  loginPage: { minHeight: 712 },
  loginBrand: { height: 112, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
  loginLogo: { width: 68, height: 78, resizeMode: 'contain' },
  brandName: { fontSize: 31, lineHeight: 44, fontWeight: '700' },
  field: { gap: 12 },
  fieldLabel: { fontSize: 12, lineHeight: 19, color: '#625D50', fontWeight: '700' },
  inputFrame: { minHeight: 52, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E3E8DC', borderRadius: 14, paddingLeft: 17, paddingRight: 12, gap: 13 },
  tallInput: { minHeight: 58, borderWidth: 2, borderRadius: 18 },
  input: { flex: 1, minWidth: 0, paddingVertical: 12, fontSize: 14 },
  eyeButton: { minWidth: 32, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  loginPassword: { marginTop: 12 },
  loginSubmit: { marginTop: 16 },
  authButton: { minHeight: 52, borderRadius: 27 },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 18, marginVertical: 23 },
  divider: { flex: 1, height: 1, backgroundColor: '#E3E8DC' },
  orText: { fontSize: 12 },
  socialButton: { minHeight: 54, borderRadius: 27, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, marginBottom: 12 },
  googleButton: { borderWidth: 2, borderColor: '#E3E8DC', backgroundColor: '#FFFFFF' },
  googleMark: { width: 28, fontSize: 24, fontWeight: '700', color: '#4285F4' },
  socialLabel: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '700', marginRight: 25 },
  kakaoButton: { backgroundColor: '#FEE500' },
  kakaoLabel: { color: '#1D2520' },
  recovery: { minHeight: 58, alignItems: 'center', justifyContent: 'center' },
  smallText: { fontSize: 12, color: '#625D50' },
  authFooter: { minHeight: 50, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  loginFooter: { marginTop: 'auto', paddingTop: 16, borderTopWidth: 1, borderColor: '#E3E8DC' },
  textLink: { color: colors.green, fontSize: 13, fontWeight: '700' },
  signupPage: { paddingTop: 30, minHeight: 712 },
  signupIntro: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 34 },
  introText: { flex: 1 },
  introTitle: { fontSize: 24, lineHeight: 34, fontWeight: '700' },
  introDescription: { fontSize: 12, marginTop: 9 },
  signupLogo: { width: 54, height: 60, resizeMode: 'contain' },
  signupPassword: { marginTop: 20 },
  fieldHint: { fontSize: 11, marginTop: 8 },
  signupConfirmation: { marginTop: 22 },
  agreements: { marginTop: 22, gap: 4 },
  agreementRow: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 12 },
  agreementCheck: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  agreementText: { fontSize: 13, flex: 1 },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { backgroundColor: colors.green },
  signupSubmit: { marginTop: 'auto', paddingTop: 32 },
  policyBackdrop: { flex: 1, backgroundColor: 'rgba(12,29,19,.50)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  policyCard: { width: '100%', maxWidth: 440, maxHeight: '82%', backgroundColor: '#fff', borderRadius: 20, padding: 20, gap: 12 },
  policyScroll: { flexGrow: 0, flexShrink: 1 },
  policyBody: { lineHeight: 23 },
  myPage: { padding: 20, paddingTop: 16, paddingBottom: 24, backgroundColor: '#FFFFFF' },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#EEE3D3', alignItems: 'center', justifyContent: 'center' },
  avatarLogo: { width: 44, height: 48, resizeMode: 'contain' },
  profileText: { flex: 1, minWidth: 0 },
  stats: { flexDirection: 'row', alignItems: 'center', borderRadius: 16, backgroundColor: '#F2F6ED', marginTop: 20 },
  stat: { flex: 1, minHeight: 64, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, gap: 6 },
  statLabel: { fontSize: 12, color: '#625D50' },
  statDivider: { width: 1, height: 32, backgroundColor: '#E3E8DC' },
  ownedHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24, marginBottom: 8 },
  sectionTitle: { fontSize: 20 },
  manage: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 20, backgroundColor: '#F2F6ED' },
  manageText: { color: colors.green, fontSize: 12, fontWeight: '700' },
  ownedCard: { borderRadius: 16, backgroundColor: '#F2F6ED', padding: 16 },
  purchaseList: { gap: 16 },
  purchaseItem: { gap: 14 },
  purchaseSummary: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  purchaseCover: { width: 56, height: 80 },
  purchaseActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  ownedInfo: { minHeight: 0, paddingVertical: 8, paddingHorizontal: 0 },
  myMenus: { marginTop: 24 },
  menu: { minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: 16 },
  menuIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#F2F6ED', alignItems: 'center', justifyContent: 'center' },
  warmIcon: { backgroundColor: '#EEE3D3' },
  menuText: { flex: 1, gap: 5 },
  menuTitle: { fontSize: 17, fontWeight: '700' },
  menuSubtitle: { fontSize: 11 },
  menuDivider: { height: 1, backgroundColor: '#E3E8DC', marginLeft: 60 },
  accountPage: { flexGrow: 1, padding: 20, paddingTop: 24, minHeight: 712, backgroundColor: '#FFFFFF' },
  accountCard: { minHeight: 164, borderRadius: 22, backgroundColor: '#F2F6ED', padding: 20 },
  accountAvatar: { width: 52, height: 52, borderRadius: 26 },
  accountDivider: { height: 1, backgroundColor: '#E3E8DC', marginTop: 18, marginBottom: 10 },
  accountIdRow: { flexDirection: 'row', alignItems: 'center' },
  accountIdLabel: { width: 92, fontSize: 12 },
  accountSection: { fontSize: 18, marginTop: 38, marginBottom: 14 },
  infoRow: { minHeight: 58, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderColor: '#E3E8DC' },
  infoLabel: { fontSize: 13, color: '#625D50' },
  passwordMenu: { marginTop: 24 },
  withdrawLink: { minHeight: 76, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  withdrawLabel: { color: colors.brown, fontSize: 13, fontWeight: '600' },
  logoutArea: { marginTop: 'auto', paddingTop: 32 },
  logout: { minHeight: 52, borderRadius: 26, backgroundColor: '#F2F6ED', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16 },
  logoutText: { fontSize: 14, fontWeight: '700' },
  passwordPage: { minHeight: 712, paddingTop: 36, paddingBottom: 28 },
  passwordIntro: { marginTop: 12, marginBottom: 44, fontSize: 13 },
  passwordGap: { marginTop: 32 },
  passwordHint: { marginTop: 18, fontSize: 11 },
  passwordSubmit: { marginTop: 'auto', paddingTop: 42 },
  withdrawPage: { paddingHorizontal: 24, paddingBottom: 12, paddingTop: 16 },
  warning: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#EEE3D3', alignItems: 'center', justifyContent: 'center' },
  withdrawTitle: { marginTop: 26, fontSize: 23, lineHeight: 32 },
  withdrawDescription: { marginTop: 20, fontSize: 14, lineHeight: 22, color: '#625D50' },
  withdrawHint: { marginTop: 20, marginBottom: 24, fontSize: 11 },
  withdrawField: { marginBottom: 20 },
  withdrawAction: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  settingsPage: { paddingHorizontal: 24, paddingBottom: 4, gap: 10 },
  settingsTitle: { fontSize: 20, lineHeight: 28, marginBottom: 4 },
  settingsLabel: { fontSize: 12, fontWeight: '600', color: '#625D50' },
  themeRow: { flexDirection: 'row', gap: 7, marginBottom: 6 },
  themeItem: { flex: 1, alignItems: 'center', gap: 8 },
  themePreview: { width: '100%', height: 47, borderRadius: 17, borderWidth: 2, borderColor: '#E3E8DC', alignItems: 'center', justifyContent: 'center' },
  previewLetter: { fontSize: 22, lineHeight: 34 },
  themeCheck: { position: 'absolute', right: -1, top: -1, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  themeLabel: { fontSize: 11, lineHeight: 16 },
  selectedBorder: { borderColor: colors.green },
  selectedText: { color: colors.green, fontWeight: '600' },
  lightText: { color: '#FFFFFF' },
  fontGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  fontTile: { width: '48%', minWidth: 130, flexGrow: 1, height: 42, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, borderRadius: 16, borderWidth: 2, borderColor: '#E3E8DC', backgroundColor: '#F2F6ED' },
  fontPreview: { fontSize: 20, lineHeight: 30, color: '#625D50' },
  fontLabel: { flex: 1, fontSize: 13, color: '#625D50' },
  sizeRow: { flexDirection: 'row', backgroundColor: '#F2F6ED', borderRadius: 24, minHeight: 44, padding: 4, marginBottom: 4 },
  sizeOption: { flex: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sizeSelected: { backgroundColor: '#FFFFFF' },
  settingRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  settingName: { fontSize: 13, flexShrink: 1 },
  unsupportedSetting: { opacity: 0.45 },
  modeRow: { width: '64%', maxWidth: 204, flexShrink: 0, flexDirection: 'row', backgroundColor: '#F2F6ED', borderRadius: 24, padding: 4, minHeight: 44 },
  modeOption: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 20 },
  modeSelected: { backgroundColor: colors.green },
  modeLabel: { fontSize: 12 },
  applyButton: { minHeight: 44, paddingVertical: 10, borderRadius: 20, marginTop: 2 },
});
// #endregion
