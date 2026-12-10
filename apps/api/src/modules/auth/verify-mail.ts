// 이메일 인증 메일 (가입 · 다시 보내기 · 간편 가입에서 이메일을 따로 입력했을 때)
import { EMAIL_VERIFY_TTL_HOURS } from '@outpaly/shared';
import { env } from '../../config/env.ts';
import { linkMail, sendMail } from '../../lib/mail.ts';
import { createAuthToken } from './tokens.ts';

export async function sendVerifyMail(userId: string, email: string) {
  const token = await createAuthToken(userId, 'VERIFY_EMAIL', EMAIL_VERIFY_TTL_HOURS * 3600_000);
  await sendMail(
    linkMail(
      email,
      '[OutPaly] 이메일 주소를 확인해 주세요',
      'OutPaly 에 가입해 주셔서 고마워요. 아래 버튼을 누르면 이메일 인증이 끝나요.',
      '이메일 인증하기',
      `${env.WEB_ORIGIN}/verify-email#token=${token}`,
      `이 링크는 ${EMAIL_VERIFY_TTL_HOURS}시간 동안 한 번만 쓸 수 있어요. 가입한 적이 없다면 이 메일은 무시해 주세요.`
    )
  );
}
