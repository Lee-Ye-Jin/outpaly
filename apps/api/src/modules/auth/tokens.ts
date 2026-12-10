// 메일 링크용 일회용 토큰. 원문은 메일에만 보내고 DB 에는 SHA-256 해시만 저장한다 (세션 토큰과 같은 방식).
// 같은 종류의 새 토큰을 만들면 이전 것은 무효가 된다.

import { createHash, randomBytes } from 'node:crypto';
import type { AuthTokenKind } from '@prisma/client';
import { prisma } from '../../lib/prisma.ts';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createAuthToken(userId: string, kind: AuthTokenKind, ttlMs: number): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.authToken.deleteMany({ where: { userId, kind, usedAt: null } }),
    prisma.authToken.create({ data: { id: hash(token), userId, kind, expiresAt: new Date(Date.now() + ttlMs) } })
  ]);
  return token;
}

/** 토큰을 쓴다 (한 번만). 맞으면 사용자 id, 없거나·만료·이미 썼으면 null */
export async function consumeAuthToken(token: string, kind: AuthTokenKind): Promise<string | null> {
  const id = hash(token);
  // 동시에 두 번 눌러도 한 번만 성공하도록 "아직 안 쓴 것"만 바꾼다
  const { count } = await prisma.authToken.updateMany({ where: { id, kind, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  if (count === 0) return null;
  const row = await prisma.authToken.findUnique({ where: { id }, select: { userId: true } });
  return row?.userId ?? null;
}

/** 마지막으로 이 종류의 메일을 보낸 지 ms 이내인가 (메일 폭탄 방지) */
export async function sentRecently(userId: string, kind: AuthTokenKind, ms: number): Promise<boolean> {
  const last = await prisma.authToken.findFirst({ where: { userId, kind }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  return !!last && Date.now() - last.createdAt.getTime() < ms;
}
