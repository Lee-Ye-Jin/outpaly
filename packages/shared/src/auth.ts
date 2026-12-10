// 회원가입·로그인 입력 검증. 웹 폼과 API 가 같은 규칙을 쓴다.

import { z } from 'zod';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const Email = z
  .string({ error: '이메일을 입력해 주세요.' })
  .trim()
  .min(1, { error: '이메일을 입력해 주세요.' })
  .toLowerCase()
  .pipe(z.email({ error: '올바른 이메일 형식이 아니에요.' }).max(254, { error: '이메일이 너무 길어요.' }));

export const NewPassword = z
  .string({ error: '비밀번호를 입력해 주세요.' })
  .min(PASSWORD_MIN, { error: `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.` })
  .max(PASSWORD_MAX, { error: `비밀번호는 ${PASSWORD_MAX}자 이하여야 해요.` });

/** 이용약관·개인정보 처리방침 버전 (= 시행일). 내용을 바꾸면 날짜를 올린다 */
export const LEGAL_VERSION = '2026-12-10';

const mustAgree = (message: string) => z.literal(true, { error: message });

export const RegisterInput = z.object({
  email: Email,
  password: NewPassword,
  /** 필수 동의 3가지 (가입할 때 버전·시각을 기록한다) */
  agreeTerms: mustAgree('이용약관에 동의해 주세요.'),
  agreePrivacy: mustAgree('개인정보 수집·이용에 동의해 주세요.'),
  agreeAge: mustAgree('만 14세 이상만 가입할 수 있어요.'),
  displayName: z
    .string()
    .trim()
    .max(40, { error: '이름은 40자 이하여야 해요.' })
    .optional()
    .transform((v) => (v ? v : undefined))
});
export type RegisterInput = z.input<typeof RegisterInput>;

export const LoginInput = z.object({
  email: Email,
  password: z
    .string({ error: '비밀번호를 입력해 주세요.' })
    .min(1, { error: '비밀번호를 입력해 주세요.' })
    .max(PASSWORD_MAX, { error: '비밀번호가 올바르지 않아요.' })
});
export type LoginInput = z.input<typeof LoginInput>;

// ---------- 계정 설정 ----------

export const UpdateProfileInput = z.object({
  /** 빈 값 = 이름 없음 (이메일로 표시) */
  displayName: z
    .string()
    .trim()
    .max(40, { error: '이름은 40자 이하여야 해요.' })
    .nullable()
    .transform((v) => (v ? v : null))
});
export type UpdateProfileInput = z.input<typeof UpdateProfileInput>;

const CurrentPassword = z
  .string({ error: '지금 비밀번호를 입력해 주세요.' })
  .min(1, { error: '지금 비밀번호를 입력해 주세요.' })
  .max(PASSWORD_MAX, { error: '비밀번호가 올바르지 않아요.' });

export const ChangePasswordInput = z
  .object({ currentPassword: CurrentPassword, newPassword: NewPassword })
  .refine((v) => v.currentPassword !== v.newPassword, { error: '지금 비밀번호와 다른 비밀번호로 정해 주세요.', path: ['newPassword'] });
export type ChangePasswordInput = z.input<typeof ChangePasswordInput>;

/** 탈퇴: 비밀번호와 확인 문구("탈퇴")를 함께 받는다 */
export const DELETE_ACCOUNT_PHRASE = '탈퇴';
export const DeleteAccountInput = z.object({
  password: CurrentPassword,
  confirm: z.literal(DELETE_ACCOUNT_PHRASE, { error: `확인 칸에 "${DELETE_ACCOUNT_PHRASE}"라고 입력해 주세요.` })
});
export type DeleteAccountInput = z.input<typeof DeleteAccountInput>;

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
  /** 지금 버전의 업로드 권리 동의를 했는가 (안 했으면 음원·이미지·영상 업로드가 막힌다) */
  uploadConsent: boolean;
  /** 이메일 인증을 마쳤는가 */
  emailVerified: boolean;
}

// ---------- 이메일 인증 · 비밀번호 재설정 ----------
// 메일의 링크(주소 # 뒤의 토큰)로 확인한다. 토큰은 한 번만 쓸 수 있다

export const EMAIL_VERIFY_TTL_HOURS = 24;
export const PASSWORD_RESET_TTL_MINUTES = 60;
const LinkToken = z.string({ error: '링크가 올바르지 않아요.' }).min(20, { error: '링크가 올바르지 않아요.' }).max(200, { error: '링크가 올바르지 않아요.' });

export const VerifyEmailInput = z.object({ token: LinkToken });
export type VerifyEmailInput = z.input<typeof VerifyEmailInput>;

export const RequestPasswordResetInput = z.object({ email: Email });
export type RequestPasswordResetInput = z.input<typeof RequestPasswordResetInput>;

export const ResetPasswordInput = z.object({ token: LinkToken, newPassword: NewPassword });
export type ResetPasswordInput = z.input<typeof ResetPasswordInput>;

// ---------- 업로드 권리 동의 ----------
// 처음 업로드할 때 한 번 받는다. 문구를 바꾸면 버전을 올려 다시 받는다.
export const UPLOAD_CONSENT_VERSION = 1;
export const UPLOAD_CONSENT_ITEMS = [
  '직접 만들었거나, 권리자에게 사용 허락을 받았거나, 라이선스 조건에 맞게 쓸 수 있는 파일만 올릴게요.',
  '파일을 가지고 있다는 것만으로 영상에 쓸 권리가 생기지 않는다는 것을 알고 있어요.',
  '올린 파일과 만든 영상의 권리 문제는 올린 사람에게 책임이 있다는 데 동의해요.'
] as const;
export const UploadConsentInput = z.object({
  version: z.literal(UPLOAD_CONSENT_VERSION, { error: '동의 문구가 바뀌었어요. 새로고침한 뒤 다시 확인해 주세요.' })
});
export type UploadConsentInput = z.input<typeof UploadConsentInput>;

export interface AuthResponse {
  user: AuthUser;
}
