import { MemberRequestError, type MemberSessionClient } from './memberSession.ts';

/** 계정 입력란 아래에 표시할 고정 오류입니다. */
export type AccountErrors = Partial<Record<'email' | 'currentPassword' | 'password' | 'passwordConfirmation' | 'request', string>>;

/** 현재 비밀번호를 다시 확인한 뒤 본인 계정만 탈퇴합니다. */
export async function withdrawMember(client: MemberSessionClient, currentPassword: string): Promise<void> {
  const result = await client.request('/api/members/account', {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword }),
  });
  if (result !== null) throw new Error('회원 탈퇴 응답을 확인하지 못했습니다.');
}

/** 서버의 알려진 코드만 입력 오류로 바꾸며 비밀번호나 응답 원문은 표시하지 않습니다. */
export function accountErrors(failure: unknown): AccountErrors {
  if (failure instanceof MemberRequestError) {
    switch (failure.code) {
      case 'INVALID_EMAIL': return { email: '올바른 이메일을 입력해 주세요.' };
      case 'INVALID_CURRENT_PASSWORD': return { currentPassword: '현재 비밀번호를 확인해 주세요.' };
      case 'INVALID_PASSWORD': return { password: '영문과 숫자를 포함한 비밀번호를 8자 이상 입력해 주세요.' };
      case 'PASSWORD_TOO_LONG': return { password: '비밀번호는 UTF-8 기준 72바이트까지 입력할 수 있습니다.' };
      case 'PASSWORD_CONFIRMATION_MISMATCH': return { passwordConfirmation: '비밀번호 확인을 같은 값으로 입력해 주세요.' };
    }
    if (failure.status === 401) return { request: '로그인이 만료됐습니다. 다시 로그인해 주세요.' };
  }
  return { request: '요청을 처리하지 못했습니다. 다시 시도해 주세요.' };
}
