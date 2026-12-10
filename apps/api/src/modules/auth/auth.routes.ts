import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { Prisma } from '@prisma/client';
import {
  EMAIL_VERIFY_TTL_HOURS,
  PASSWORD_RESET_TTL_MINUTES,
  RequestPasswordResetInput,
  ResetPasswordInput,
  VerifyEmailInput,
  ChangePasswordInput, DeleteAccountInput, LEGAL_VERSION, LoginInput, RegisterInput, UpdateProfileInput, UploadConsentInput, UPLOAD_CONSENT_VERSION, type AuthResponse } from '@outpaly/shared';
import { env } from '../../config/env.ts';
import { prisma } from '../../lib/prisma.ts';
import { parseBody } from '../../lib/validate.ts';
import { HttpError } from '../../middleware/error.ts';
import { currentUser, requireAuth } from '../../middleware/auth.ts';
import { deleteAccount } from '@outpaly/trash';
import { linkMail, sendMail } from '../../lib/mail.ts';
import { consumeAuthToken, createAuthToken, sentRecently } from './tokens.ts';
import { storage } from '../../lib/storage/index.ts';
import { getDummyHash, hashPassword, verifyPassword } from './password.ts';
import {
  clearSessionCookie,
  createSession,
  destroyOtherSessions,
  destroySession,
  purgeExpiredSessions,
  setSessionCookie,
  toAuthUser
} from './session.ts';

export const authRouter = Router();

// 비밀번호 대입 공격 방지: IP 당 15분에 20회
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  handler: (_req, res) => {
    res.status(429).json({
      error: { code: 'TOO_MANY_REQUESTS', message: '시도가 너무 많아요. 잠시 후 다시 시도해 주세요.' }
    });
  }
});


authRouter.post('/register', authLimiter, async (req, res) => {
  const input = parseBody(RegisterInput, req.body);
  const passwordHash = await hashPassword(input.password);

  let user;
  try {
    user = await prisma.user.create({
      data: { email: input.email, passwordHash, displayName: input.displayName ?? null, termsVersion: LEGAL_VERSION, termsAgreedAt: new Date() }
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new HttpError(409, 'EMAIL_TAKEN', '이미 가입된 이메일이에요.', 'email');
    }
    throw e;
  }

  const { token, expiresAt } = await createSession(user.id);
  setSessionCookie(res, token, expiresAt);
  // 인증 메일은 실패해도 가입은 된다 (설정에서 다시 보낼 수 있다)
  await sendVerifyMail(user.id, user.email).catch((e: unknown) => console.error('인증 메일 실패', e));
  const body: AuthResponse = { user: toAuthUser(user) };
  res.status(201).json(body);
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const input = parseBody(LoginInput, req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  // 없는 이메일이어도 해시 비교를 해서 응답 시간으로 가입 여부를 알 수 없게 한다
  const ok = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), input.password);
  if (!user || !ok) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', '이메일 또는 비밀번호가 올바르지 않아요.');
  }

  // 기존 세션 토큰을 재사용하지 않고 새로 발급 (세션 고정 공격 방지)
  if (req.sessionToken) await destroySession(req.sessionToken);
  await purgeExpiredSessions(user.id);
  const { token, expiresAt } = await createSession(user.id);
  setSessionCookie(res, token, expiresAt);
  const body: AuthResponse = { user: toAuthUser(user) };
  res.json(body);
});

authRouter.post('/logout', async (req, res) => {
  if (req.sessionToken) await destroySession(req.sessionToken);
  clearSessionCookie(res);
  res.status(204).end();
});

/** 업로드 권리 동의 (버전·시각을 기록) */
authRouter.post('/upload-consent', requireAuth, async (req, res) => {
  const user = currentUser(req);
  parseBody(UploadConsentInput, req.body);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { uploadConsentVersion: UPLOAD_CONSENT_VERSION, uploadConsentAt: new Date() }
  });
  const body: AuthResponse = { user: toAuthUser(updated) };
  res.json(body);
});

const MAIL_COOLDOWN_MS = 60_000;

async function sendVerifyMail(userId: string, email: string) {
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

/** 이메일 인증: 메일 링크의 토큰을 확인한다 (로그인하지 않아도 된다) */
authRouter.post('/verify-email', authLimiter, async (req, res) => {
  const input = parseBody(VerifyEmailInput, req.body);
  const userId = await consumeAuthToken(input.token, 'VERIFY_EMAIL');
  if (!userId) throw new HttpError(400, 'LINK_INVALID', '링크가 만료됐거나 이미 쓴 링크예요. 설정에서 인증 메일을 다시 받아 주세요.');
  const user = await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  // 이 브라우저가 그 사용자로 로그인해 있으면 최신 정보를 돌려준다
  const body = req.user?.id === userId ? ({ user: toAuthUser(user) } satisfies AuthResponse) : { verified: true };
  res.json(body);
});

/** 인증 메일 다시 보내기 (1분에 한 번) */
authRouter.post('/verify-email/resend', authLimiter, requireAuth, async (req, res) => {
  const user = currentUser(req);
  if (user.emailVerified) {
    res.status(204).end();
    return;
  }
  if (await sentRecently(user.id, 'VERIFY_EMAIL', MAIL_COOLDOWN_MS)) {
    throw new HttpError(429, 'TOO_SOON', '방금 보냈어요. 1분 뒤에 다시 시도해 주세요.');
  }
  await sendVerifyMail(user.id, user.email);
  res.status(204).end();
});

/**
 * 비밀번호 재설정 메일 요청. 가입 여부를 알 수 없게 항상 같은 응답(204)을 준다.
 * 가입된 이메일이면 1시간짜리 링크를 보낸다 (같은 사람에게 1분에 한 번)
 */
authRouter.post('/password-reset', authLimiter, async (req, res) => {
  const input = parseBody(RequestPasswordResetInput, req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true, email: true } });
  if (user && !(await sentRecently(user.id, 'RESET_PASSWORD', MAIL_COOLDOWN_MS))) {
    const token = await createAuthToken(user.id, 'RESET_PASSWORD', PASSWORD_RESET_TTL_MINUTES * 60_000);
    await sendMail(
      linkMail(
        user.email,
        '[OutPaly] 비밀번호 재설정',
        '비밀번호를 다시 정하려면 아래 버튼을 눌러 주세요.',
        '새 비밀번호 정하기',
        `${env.WEB_ORIGIN}/reset-password#token=${token}`,
        `이 링크는 ${PASSWORD_RESET_TTL_MINUTES}분 동안 한 번만 쓸 수 있어요. 요청한 적이 없다면 이 메일은 무시해 주세요 (비밀번호는 바뀌지 않아요).`
      )
    ).catch((e: unknown) => console.error('재설정 메일 실패', e));
  }
  res.status(204).end();
});

/** 새 비밀번호 정하기: 링크 토큰 확인 → 비밀번호 변경, 모든 기기 로그아웃. 메일을 받았으니 이메일 인증도 된 것으로 본다 */
authRouter.post('/password-reset/confirm', authLimiter, async (req, res) => {
  const input = parseBody(ResetPasswordInput, req.body);
  const userId = await consumeAuthToken(input.token, 'RESET_PASSWORD');
  if (!userId) throw new HttpError(400, 'LINK_INVALID', '링크가 만료됐거나 이미 쓴 링크예요. 비밀번호 찾기를 다시 해 주세요.');
  const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { emailVerifiedAt: true } });
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(input.newPassword), emailVerifiedAt: row.emailVerifiedAt ?? new Date() }
  });
  await destroyOtherSessions(userId, undefined);
  res.status(204).end();
});

/** 이름 바꾸기 */
authRouter.patch('/me', requireAuth, async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(UpdateProfileInput, req.body);
  const updated = await prisma.user.update({ where: { id: user.id }, data: { displayName: input.displayName } });
  const body: AuthResponse = { user: toAuthUser(updated) };
  res.json(body);
});

/** 지금 비밀번호를 확인하고 바꾼다. 다른 기기의 로그인은 모두 끝낸다 (이 기기는 그대로) */
authRouter.post('/password', authLimiter, requireAuth, async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(ChangePasswordInput, req.body);
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
  if (!(await verifyPassword(row.passwordHash, input.currentPassword))) {
    throw new HttpError(400, 'WRONG_PASSWORD', '지금 비밀번호가 맞지 않아요.', 'currentPassword');
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(input.newPassword) } });
  await destroyOtherSessions(user.id, req.sessionToken);
  res.status(204).end();
});

/** 탈퇴: 비밀번호를 확인하고 계정과 모든 데이터·파일을 지운다 (되돌릴 수 없음) */
authRouter.delete('/me', authLimiter, requireAuth, async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(DeleteAccountInput, req.body);
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
  if (!(await verifyPassword(row.passwordHash, input.password))) {
    throw new HttpError(400, 'WRONG_PASSWORD', '비밀번호가 맞지 않아요.', 'password');
  }
  await deleteAccount(prisma, storage, user.id);
  clearSessionCookie(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req, res) => {
  const body: AuthResponse = { user: currentUser(req) };
  res.json(body);
});
