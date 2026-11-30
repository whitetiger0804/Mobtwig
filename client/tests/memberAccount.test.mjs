import assert from 'node:assert/strict';
import test from 'node:test';
import { accountErrors, withdrawMember } from '../src/memberAccount.ts';
import { createMemberSessionClient, MemberRequestError } from '../src/memberSession.ts';

const identity = { id: '19701', email: 'account@example.test', nickname: '계정 검사', createdAt: '2026-11-24T00:00:00Z' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const next = { currentPassword: 'Current19701', password: 'NextPassword19701', passwordConfirmation: 'NextPassword19701' };

test('본인 탈퇴 요청은 CSRF와 쿠키를 포함하고 완료 후 이전 회원 요청을 폐기합니다.', async t => {
  const calls = [];
  let finish;
  let delayedSignal;
  const client = createMemberSessionClient('https://account.example.test', async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/api/auth/session')) return json(identity);
    if (url.endsWith('/api/auth/csrf')) return json({ token: 'account-csrf', headerName: 'X-CSRF-TOKEN' });
    if (url.endsWith('/api/members/library')) {
      delayedSignal = init.signal;
      return new Promise(resolve => { finish = resolve; });
    }
    return new Response(null, { status: 204 });
  });
  t.after(() => client.dispose());
  await client.refresh();
  const oldGeneration = client.getSnapshot().generation;
  const delayed = client.request('/api/members/library');
  const rejected = assert.rejects(delayed, { name: 'AbortError' });
  await withdrawMember(client, next.currentPassword);
  const changed = calls.find(call => call.url.endsWith('/api/members/account'));
  assert.equal(changed.init.method, 'DELETE');
  assert.equal(changed.init.credentials, 'include');
  assert.equal(changed.init.headers.get('X-CSRF-TOKEN'), 'account-csrf');
  assert.deepEqual(JSON.parse(changed.init.body), { currentPassword: next.currentPassword });
  client.completeAccountChange();
  assert.equal(client.getSnapshot().status, 'anonymous');
  assert.equal(client.getSnapshot().member, null);
  assert.equal(client.getSnapshot().generation, oldGeneration + 1);
  assert.equal(delayedSignal.aborted, true);
  finish(json({ items: ['이전 회원 데이터'] }));
  await rejected;
});

test('비밀번호 확인 실패는 로그인 상태를 유지하며 응답 원문을 화면에 노출하지 않습니다.', async t => {
  const client = createMemberSessionClient('https://account.example.test', async url => {
    if (url.endsWith('/api/auth/session')) return json(identity);
    if (url.endsWith('/api/auth/csrf')) return json({ token: 'csrf', headerName: 'X-CSRF-TOKEN' });
    return json({ code: 'INVALID_CURRENT_PASSWORD', password: next.currentPassword }, 400);
  });
  t.after(() => client.dispose());
  await client.refresh();
  const before = client.getSnapshot();
  await assert.rejects(withdrawMember(client, next.currentPassword), error => {
    assert.deepEqual(accountErrors(error), { currentPassword: '현재 비밀번호를 확인해 주세요.' });
    assert.ok(!JSON.stringify(accountErrors(error)).includes(next.currentPassword));
    return true;
  });
  assert.equal(client.getSnapshot(), before);
  assert.deepEqual(accountErrors(new Error('서버 내부 정보')), { request: '요청을 처리하지 못했습니다. 다시 시도해 주세요.' });
});

test('탈퇴 요청은 소유자 ID를 받지 않고 현재 비밀번호만 전송합니다.', async t => {
  let requested;
  const client = createMemberSessionClient('https://account.example.test', async (url, init) => {
    if (url.endsWith('/api/auth/session')) return json(identity);
    if (url.endsWith('/api/auth/csrf')) return json({ token: 'csrf', headerName: 'X-CSRF-TOKEN' });
    requested = { url, init };
    return new Response(null, { status: 204 });
  });
  t.after(() => client.dispose());
  await client.refresh();
  await withdrawMember(client, next.currentPassword);
  assert.equal(requested.url, 'https://account.example.test/api/members/account');
  assert.equal(requested.init.method, 'DELETE');
  assert.deepEqual(JSON.parse(requested.init.body), { currentPassword: next.currentPassword });
  assert.equal(requested.init.headers.get('X-CSRF-TOKEN'), 'csrf');
});

test('비밀번호 찾기는 비로그인 상태에서 CSRF를 받고 이메일·새 비밀번호를 제출합니다.', async t => {
  let submitted;
  const client = createMemberSessionClient('https://account.example.test', async (url, init) => {
    if (url.endsWith('/api/auth/session')) return json({}, 401);
    if (url.endsWith('/api/auth/csrf')) return json({ token: 'public-csrf', headerName: 'X-CSRF-TOKEN' });
    submitted = { url, init };
    return new Response(null, { status: 204 });
  });
  t.after(() => client.dispose());
  await client.refresh();
  await client.resetPassword(identity.email, next.password, next.passwordConfirmation);
  assert.equal(submitted.url, 'https://account.example.test/api/auth/password-reset');
  assert.equal(submitted.init.method, 'POST');
  assert.equal(submitted.init.credentials, 'include');
  assert.equal(new Headers(submitted.init.headers).get('X-CSRF-TOKEN'), 'public-csrf');
  assert.deepEqual(JSON.parse(submitted.init.body), { email: identity.email, password: next.password, passwordConfirmation: next.password });
  assert.equal(client.getSnapshot().status, 'anonymous');
});

test('계정 입력 오류는 가입과 동일한 필드 위치로 연결됩니다.', () => {
  assert.ok(accountErrors(new MemberRequestError(400, 'INVALID_PASSWORD')).password.includes('8자'));
  assert.ok(accountErrors(new MemberRequestError(400, 'PASSWORD_TOO_LONG')).password.includes('72바이트'));
  assert.ok(accountErrors(new MemberRequestError(400, 'PASSWORD_CONFIRMATION_MISMATCH')).passwordConfirmation);
  assert.ok(accountErrors(new MemberRequestError(400, 'INVALID_EMAIL')).email);
  assert.ok(accountErrors(new MemberRequestError(401, null)).request.includes('로그인'));
});
