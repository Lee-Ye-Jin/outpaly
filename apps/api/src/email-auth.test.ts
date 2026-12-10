// 이메일 인증 · 비밀번호 재설정 (메일은 테스트용 보관함 devOutbox 로 확인)

import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from './app.ts';
import { devOutbox } from './lib/mail.ts';
import { signedInAgent } from '../test/helpers.ts';

const app = createApp();
const prisma = new PrismaClient();
const PASSWORD = 'correct horse battery';

/** 이 주소로 온 마지막 메일의 링크 토큰 */
function lastToken(email: string, path: string): string {
  const mail = [...devOutbox()].reverse().find((m) => m.to === email && m.text.includes(path));
  const m = mail && new RegExp(`${path}#token=([\\w-]+)`).exec(mail.text);
  if (!m) throw new Error(`${email} 에게 ${path} 메일이 없음`);
  return m[1]!;
}

describe('이메일 인증', () => {
  it('가입하면 인증 메일이 오고, 링크(토큰)로 인증된다. 같은 링크는 두 번 쓸 수 없다', async () => {
    const { agent, email } = await signedInAgent(app);
    expect((await agent.get('/api/auth/me')).body.user.emailVerified).toBe(false);
    const mail = [...devOutbox()].reverse().find((m) => m.to === email)!;
    expect(mail.subject).toContain('이메일 주소');
    expect(mail.html).toContain('이메일 인증하기');
    const token = lastToken(email, '/verify-email');

    const res = await agent.post('/api/auth/verify-email').send({ token }).expect(200);
    expect(res.body.user.emailVerified).toBe(true);
    expect((await agent.get('/api/auth/me')).body.user.emailVerified).toBe(true);
    expect((await agent.post('/api/auth/verify-email').send({ token })).status).toBe(400);
    // DB 에는 원문이 아니라 해시만
    expect(await prisma.authToken.count({ where: { id: token } })).toBe(0);
  });

  it('로그인하지 않은 브라우저(다른 기기)에서 링크를 열어도 인증된다', async () => {
    const { email, userId } = await signedInAgent(app);
    await request(app).post('/api/auth/verify-email').send({ token: lastToken(email, '/verify-email') }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).emailVerifiedAt).not.toBeNull();
  });

  it('다시 보내기: 1분 안에는 429, 새 메일을 보내면 이전 링크는 무효', async () => {
    const { agent, email, userId } = await signedInAgent(app);
    const first = lastToken(email, '/verify-email');
    expect((await agent.post('/api/auth/verify-email/resend')).status).toBe(429);
    // 1분이 지난 것처럼
    await prisma.authToken.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - 120_000) } });
    await agent.post('/api/auth/verify-email/resend').expect(204);
    const second = lastToken(email, '/verify-email');
    expect(second).not.toBe(first);
    expect((await agent.post('/api/auth/verify-email').send({ token: first })).status).toBe(400);
    await agent.post('/api/auth/verify-email').send({ token: second }).expect(200);
  });

  it('만료된 링크는 400', async () => {
    const { agent, email, userId } = await signedInAgent(app);
    await prisma.authToken.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await agent.post('/api/auth/verify-email').send({ token: lastToken(email, '/verify-email') });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('LINK_INVALID');
  });
});

describe('비밀번호 재설정', () => {
  it('가입 여부와 상관없이 같은 응답, 가입된 이메일에만 메일', async () => {
    const before = devOutbox().length;
    await request(app).post('/api/auth/password-reset').send({ email: `nobody-${Date.now()}@test.outpaly` }).expect(204);
    expect(devOutbox().length).toBe(before);
  });

  it('링크로 새 비밀번호를 정하면 모든 기기가 로그아웃되고 새 비밀번호로 로그인된다. 이메일도 인증된다', async () => {
    const { agent, email, userId } = await signedInAgent(app);
    await request(app).post('/api/auth/password-reset').send({ email: email.toUpperCase() }).expect(204);
    const token = lastToken(email, '/reset-password');

    expect((await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'short' })).status).toBe(400);
    await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'brand new password' }).expect(204);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: 'brand new password' })).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).emailVerifiedAt).not.toBeNull();
    // 같은 링크로 다시는 못 바꾼다
    expect((await request(app).post('/api/auth/password-reset/confirm').send({ token, newPassword: 'another password!' })).status).toBe(400);
  });

  it('같은 사람에게는 1분에 한 번만 보낸다', async () => {
    const { email } = await signedInAgent(app);
    await request(app).post('/api/auth/password-reset').send({ email }).expect(204);
    const count = devOutbox().filter((m) => m.to === email && m.text.includes('/reset-password')).length;
    await request(app).post('/api/auth/password-reset').send({ email }).expect(204);
    expect(devOutbox().filter((m) => m.to === email && m.text.includes('/reset-password')).length).toBe(count);
  });
});
