// 서버 세션. 브라우저에는 무작위 토큰만 HttpOnly 쿠키로 주고, DB 에는 그 토큰의 SHA-256 해시를 저장한다.
// DB 가 유출돼도 해시로는 세션을 가로챌 수 없다.

import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions, Response } from 'express';
import { env } from '../../config/env.ts';
import { UPLOAD_CONSENT_VERSION, type AuthUser } from '@outpaly/shared';
import { prisma } from '../../lib/prisma.ts';

/** 브라우저에 주는 사용자 정보를 만들 때 읽는 칸 */
export const AUTH_USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  uploadConsentVersion: true,
  emailVerifiedAt: true,
  passwordHash: true,
  oauthAccounts: { select: { provider: true }, orderBy: { createdAt: 'asc' } }
} as const;

type AuthUserRow = {
  id: string;
  email: string;
  displayName: string | null;
  uploadConsentVersion: number | null;
  emailVerifiedAt: Date | null;
  passwordHash: string | null;
  oauthAccounts: { provider: string }[];
};

/** DB 사용자 → 브라우저에 주는 사용자 정보 (비밀번호 해시는 "있는지"만 알린다) */
export const toAuthUser = (u: AuthUserRow): AuthUser => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  uploadConsent: u.uploadConsentVersion === UPLOAD_CONSENT_VERSION,
  emailVerified: u.emailVerifiedAt !== null,
  hasPassword: u.passwordHash !== null,
  oauthProviders: u.oauthAccounts.map((a) => a.provider as AuthUser['oauthProviders'][number])
});

/** 이 사용자의 최신 정보 (바꾼 뒤 응답에 쓴다) */
export async function authUserById(id: string): Promise<AuthUser> {
  return toAuthUser(await prisma.user.findUniqueOrThrow({ where: { id }, select: AUTH_USER_SELECT }));
}

export const SESSION_COOKIE = 'op_session';
const DAY = 24 * 60 * 60 * 1000;
const SESSION_TTL = 30 * DAY;
/** 만료까지 이보다 적게 남았으면 연장 (자주 쓰는 사용자는 계속 로그인 상태) */
const RENEW_WITHIN = 15 * DAY;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function cookieOptions(expiresAt: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: expiresAt
  };
}

export async function createSession(userId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL);
  await prisma.session.create({ data: { id: hashToken(token), userId, expiresAt } });
  return { token, expiresAt };
}

export async function findValidSession(token: string) {
  const session = await prisma.session.findUnique({
    where: { id: hashToken(token) },
    include: { user: { select: AUTH_USER_SELECT } }
  });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  return session;
}

/** 만료가 가까우면 연장하고 새 만료 시각을 돌려준다. 연장하지 않았으면 null */
export async function renewIfNeeded(sessionId: string, expiresAt: Date): Promise<Date | null> {
  if (expiresAt.getTime() - Date.now() > RENEW_WITHIN) return null;
  const next = new Date(Date.now() + SESSION_TTL);
  await prisma.session.update({ where: { id: sessionId }, data: { expiresAt: next } });
  return next;
}

export async function destroySession(token: string) {
  await prisma.session.deleteMany({ where: { id: hashToken(token) } });
}

/** 지금 세션만 남기고 이 사용자의 다른 세션(다른 기기 로그인)을 모두 끝낸다 */
export async function destroyOtherSessions(userId: string, keepToken: string | undefined) {
  await prisma.session.deleteMany({ where: { userId, ...(keepToken ? { id: { not: hashToken(keepToken) } } : {}) } });
}

export async function purgeExpiredSessions(userId: string) {
  await prisma.session.deleteMany({ where: { userId, expiresAt: { lte: new Date() } } });
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date) {
  res.cookie(SESSION_COOKIE, token, cookieOptions(expiresAt));
}

export function clearSessionCookie(res: Response) {
  const { expires: _expires, ...opts } = cookieOptions(new Date(0));
  res.clearCookie(SESSION_COOKIE, opts);
}
