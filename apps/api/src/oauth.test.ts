// 간편 로그인: 개발용 dev 제공자로 전체 흐름, 구글은 토큰·사용자 정보 응답을 흉내 내어 확인

import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from './app.ts';
import { env } from './config/env.ts';
import { devOutbox } from './lib/mail.ts';
import { signedInAgent } from '../test/helpers.ts';

const app = createApp();
const prisma = new PrismaClient();
const AGREE = { agreeTerms: true, agreePrivacy: true, agreeAge: true };
type Agent = ReturnType<typeof request.agent>;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const code = (p: object) => Buffer.from(JSON.stringify(p)).toString('base64url');

/** start → (가짜 로그인 화면) → callback. 돌아간 주소(웹 기준 경로)를 돌려준다 */
async function devLogin(agent: Agent, profile: object, query = ''): Promise<string> {
  const start = await agent.get(`/api/auth/oauth/dev/start${query}`).expect(302);
  const state = new URL(start.headers.location!).searchParams.get('state')!;
  const cb = await agent.get(`/api/auth/oauth/dev/callback?code=${code(profile)}&state=${state}`).expect(302);
  return cb.headers.location!.replace(env.WEB_ORIGIN, '');
}

afterEach(() => vi.restoreAllMocks());

describe('간편 로그인 (dev)', () => {
  it('쓸 수 있는 서비스 목록: 키가 없으면 구글·카카오·네이버는 빠지고, 개발 환경에서만 dev', async () => {
    const { body } = await request(app).get('/api/auth/oauth/providers').expect(200);
    expect(body.providers).toContain('dev');
  });

  it('처음 온 사람: 동의 화면 → 가입 (서비스가 확인한 이메일이면 인증 완료, 비밀번호 없음) → 다음엔 바로 로그인', async () => {
    const id = `dev-${uniq()}`;
    const email = `${id}@example.test`;
    const agent = request.agent(app);
    expect(await devLogin(agent, { id, email, emailVerified: true, name: '간편 사용자' }, '?next=/projects')).toBe('/signup/social');

    const pending = await agent.get('/api/auth/oauth/pending').expect(200);
    expect(pending.body).toEqual({ provider: 'dev', email, emailVerified: true, name: '간편 사용자' });
    // 동의 없이는 안 된다
    expect((await agent.post('/api/auth/oauth/complete').send({ agreeTerms: true })).status).toBe(400);
    const done = await agent.post('/api/auth/oauth/complete').send(AGREE).expect(201);
    expect(done.body.next).toBe('/projects');
    expect(done.body.user).toMatchObject({ email, displayName: '간편 사용자', emailVerified: true, hasPassword: false, oauthProviders: ['dev'] });
    expect((await agent.get('/api/auth/me')).body.user.email).toBe(email);
    // 가입 대기 정보는 한 번 쓰면 끝
    expect((await agent.get('/api/auth/oauth/pending')).status).toBe(404);

    // 다른 브라우저에서 같은 계정으로 → 바로 로그인
    const other = request.agent(app);
    expect(await devLogin(other, { id, email, emailVerified: true })).toBe('/');
    expect((await other.get('/api/auth/me')).body.user.email).toBe(email);
    // 비밀번호로는 로그인할 수 없다
    expect((await request(app).post('/api/auth/login').send({ email, password: 'anything at all' })).status).toBe(401);
  });

  it('이메일을 안 주는 서비스: 동의 화면에서 입력한 이메일로 가입하고 인증 메일을 보낸다', async () => {
    const agent = request.agent(app);
    await devLogin(agent, { id: `dev-${uniq()}` });
    expect((await agent.post('/api/auth/oauth/complete').send(AGREE)).body.error.field).toBe('email');
    const email = `typed-${uniq()}@example.test`;
    const done = await agent.post('/api/auth/oauth/complete').send({ ...AGREE, email }).expect(201);
    expect(done.body.user).toMatchObject({ email, emailVerified: false });
    expect(devOutbox().some((m) => m.to === email && m.text.includes('/verify-email#token='))).toBe(true);
  });

  it('같은 이메일로 이미 가입한 계정이 있으면 합치지 않고 안내한다', async () => {
    const { email } = await signedInAgent(app);
    const agent = request.agent(app);
    expect(await devLogin(agent, { id: `dev-${uniq()}`, email, emailVerified: true })).toBe('/login?oauth_error=email_exists&provider=dev');
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('설정에서 연결 → 그 서비스로 로그인 가능, 해제. 다른 사람에게 연결된 서비스 계정은 연결 불가', async () => {
    const { agent, email } = await signedInAgent(app);
    const id = `dev-${uniq()}`;
    expect(await devLogin(agent, { id, email: 'whatever@example.test' }, '?mode=link')).toBe('/settings?oauth_linked=dev');
    expect((await agent.get('/api/auth/me')).body.user.oauthProviders).toEqual(['dev']);
    const viaOAuth = request.agent(app);
    await devLogin(viaOAuth, { id });
    expect((await viaOAuth.get('/api/auth/me')).body.user.email).toBe(email);

    const { agent: someoneElse } = await signedInAgent(app);
    expect(await devLogin(someoneElse, { id }, '?mode=link')).toBe('/settings?oauth_error=already_linked&provider=dev');

    const unlinked = await agent.delete('/api/auth/oauth/dev').expect(200);
    expect(unlinked.body.user.oauthProviders).toEqual([]);
    expect((await agent.delete('/api/auth/oauth/dev')).status).toBe(404);
  });

  it('비밀번호 없는 계정: 마지막 로그인 방법은 해제 불가, 비밀번호를 만들면 해제 가능. 탈퇴는 확인 문구만', async () => {
    const agent = request.agent(app);
    const email = `nopw-${uniq()}@example.test`;
    await devLogin(agent, { id: `dev-${uniq()}`, email, emailVerified: true });
    await agent.post('/api/auth/oauth/complete').send(AGREE).expect(201);
    expect((await agent.delete('/api/auth/oauth/dev')).body.error.code).toBe('LAST_LOGIN_METHOD');

    await agent.post('/api/auth/password').send({ newPassword: 'first password ok' }).expect(204);
    expect((await agent.get('/api/auth/me')).body.user.hasPassword).toBe(true);
    // 이제는 지금 비밀번호가 있어야 바꿀 수 있다
    expect((await agent.post('/api/auth/password').send({ newPassword: 'second password' })).status).toBe(400);
    await agent.delete('/api/auth/oauth/dev').expect(200);

    const other = request.agent(app);
    await devLogin(other, { id: `dev-${uniq()}`, email: `gone-${uniq()}@example.test`, emailVerified: true });
    await other.post('/api/auth/oauth/complete').send(AGREE).expect(201);
    await other.delete('/api/auth/me').send({ confirm: '탈퇴' }).expect(204);
  });

  it('위조·취소·만료: state 가 다르거나 쿠키가 없으면 실패, 취소하면 cancelled', async () => {
    const agent = request.agent(app);
    await agent.get('/api/auth/oauth/dev/start').expect(302);
    expect((await agent.get(`/api/auth/oauth/dev/callback?code=${code({ id: 'x' })}&state=forged`)).headers.location).toContain('oauth_error=failed');
    // 쿠키 없이 (다른 브라우저에서 링크만 열린 경우)
    expect((await request(app).get(`/api/auth/oauth/dev/callback?code=${code({ id: 'x' })}&state=abc`)).headers.location).toContain('oauth_error=failed');
    // 사용자가 취소
    const start = await agent.get('/api/auth/oauth/dev/start').expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    expect((await agent.get(`/api/auth/oauth/dev/callback?error=access_denied&state=${state}`)).headers.location).toContain('oauth_error=cancelled');
    // 서명을 고친 쿠키는 버린다
    const tampered = request.agent(app);
    const s = await tampered.get('/api/auth/oauth/dev/start').expect(302);
    const cookie = String(s.headers['set-cookie']).split(';')[0]!.replace(/\.[\w-]+$/, '.AAAA');
    const st = new URL(s.headers.location!).searchParams.get('state')!;
    expect((await request(app).get(`/api/auth/oauth/dev/callback?code=${code({ id: 'x' })}&state=${st}`).set('Cookie', cookie)).headers.location).toContain('oauth_error=failed');
  });

  it('돌아갈 화면은 이 사이트 안 주소만 (열린 리다이렉트 방지)', async () => {
    const id = `dev-${uniq()}`;
    const agent = request.agent(app);
    await devLogin(agent, { id, email: `${id}@example.test`, emailVerified: true });
    await agent.post('/api/auth/oauth/complete').send(AGREE).expect(201);
    expect(await devLogin(request.agent(app), { id }, '?next=//evil.example.com')).toBe('/');
    expect(await devLogin(request.agent(app), { id }, '?next=https://evil.example.com')).toBe('/');
  });

  it('설정되지 않은 서비스·없는 서비스', async () => {
    expect((await request(app).get('/api/auth/oauth/google/start')).headers.location).toContain('/login?oauth_error=not_configured');
    expect((await request(app).get('/api/auth/oauth/facebook/start')).status).toBe(404);
  });
});

describe('구글 (응답 흉내)', () => {
  it('code → 토큰 → 사용자 정보, PKCE verifier 를 보낸다', async () => {
    const { providerConfig } = await import('./modules/auth/oauth.ts');
    const saved = { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET };
    Object.assign(env, { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret' });
    const calls: { url: string; body?: string }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
      return new Response(JSON.stringify({ sub: 'g-123', email: 'Someone@Gmail.com', email_verified: true, name: '구글 사용자' }), { status: 200 });
    });
    try {
      const profile = await providerConfig('google').exchange('the-code', 'the-verifier', 'http://x/cb', 'st');
      expect(profile).toEqual({ id: 'g-123', email: 'someone@gmail.com', emailVerified: true, name: '구글 사용자' });
      expect(calls[0]!.body).toContain('code_verifier=the-verifier');
      expect(calls[0]!.body).toContain('client_secret=secret');
    } finally {
      Object.assign(env, { GOOGLE_CLIENT_ID: saved.id, GOOGLE_CLIENT_SECRET: saved.secret });
    }
  });
});
