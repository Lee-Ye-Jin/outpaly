import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { Prisma } from '@prisma/client';
import { ChangePasswordInput, DeleteAccountInput, LEGAL_VERSION, LoginInput, RegisterInput, UpdateProfileInput, UploadConsentInput, UPLOAD_CONSENT_VERSION, type AuthResponse } from '@outpaly/shared';
import { env } from '../../config/env.ts';
import { prisma } from '../../lib/prisma.ts';
import { parseBody } from '../../lib/validate.ts';
import { HttpError } from '../../middleware/error.ts';
import { currentUser, requireAuth } from '../../middleware/auth.ts';
import { deleteAccount } from '@outpaly/trash';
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
