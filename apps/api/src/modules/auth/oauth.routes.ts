// 간편 로그인 API (/api/auth/oauth)
//   GET    /providers              → 쓸 수 있는 서비스 목록
//   GET    /:provider/start        → 그 서비스 로그인 화면으로 (mode=login|link, next=돌아올 화면)
//   GET    /:provider/callback     → 돌아온 code 로 사용자 확인 → 로그인 / 연결 / 가입 대기(동의 화면)
//   GET    /pending                → 가입 대기 정보 (동의 화면에 보여 줄 것)
//   POST   /complete               → 동의 받고 가입 마치기
//   DELETE /:provider              → 연결 해제 (마지막 로그인 방법은 못 지운다)
//   GET    /dev/authorize          → 개발·테스트 전용 가짜 로그인 화면
// 규칙: 같은 이메일의 기존 계정과 자동으로 합치지 않는다 (남의 계정 가로채기 방지) → "로그인 후 설정에서 연결" 로 안내

import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { Prisma } from '@prisma/client';
import {
  CompleteOAuthSignupInput,
  LEGAL_VERSION,
  OAUTH_PROVIDERS,
  type AuthResponse,
  type OAuthPendingResponse,
  type OAuthProvider,
  type OAuthProvidersResponse
} from '@outpaly/shared';
import { env } from '../../config/env.ts';
import { prisma } from '../../lib/prisma.ts';
import { parseBody } from '../../lib/validate.ts';
import { HttpError } from '../../middleware/error.ts';
import { currentUser, requireAuth } from '../../middleware/auth.ts';
import { authorizeRedirect, callbackUrl, devOAuthEnabled, enabledProviders, OAuthError, openCookie, providerConfig, sealCookie, type OAuthProfile } from './oauth.ts';
import { authUserById, createSession, destroySession, purgeExpiredSessions, setSessionCookie } from './session.ts';
import { sendVerifyMail } from './verify-mail.ts';

export const oauthRouter = Router();

const FLOW_COOKIE = 'op_oauth';
const PENDING_COOKIE = 'op_oauth_pending';
const COOKIE_PATH = '/api/auth/oauth';
const FLOW_TTL = 10 * 60_000;
const PENDING_TTL = 15 * 60_000;

interface Flow {
  provider: OAuthProvider;
  state: string;
  verifier?: string;
  mode: 'login' | 'link';
  next: string;
  linkUserId?: string;
}
interface Pending extends OAuthProfile {
  provider: OAuthProvider;
  next: string;
}

const limiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test'
});
oauthRouter.use(limiter);

const cookieOpts = (maxAge: number) => ({ httpOnly: true, sameSite: 'lax' as const, secure: env.NODE_ENV === 'production', path: COOKIE_PATH, maxAge });
/** 돌아갈 화면: 같은 사이트 안의 주소만 (다른 사이트로 보내는 열린 리다이렉트 방지) */
const safeNext = (v: unknown) => (typeof v === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(v) ? v : '/');
const isProvider = (p: unknown): p is OAuthProvider => typeof p === 'string' && (OAUTH_PROVIDERS as readonly string[]).includes(p);
const toWeb = (res: Response, path: string) => res.redirect(302, `${env.WEB_ORIGIN}${path}`);

oauthRouter.get('/providers', (_req, res) => {
  const body: OAuthProvidersResponse = { providers: enabledProviders() };
  res.json(body);
});

oauthRouter.get('/pending', (req, res) => {
  const p = openCookie<Pending>(req.cookies?.[PENDING_COOKIE]);
  if (!p) throw new HttpError(404, 'NO_PENDING', '간편 가입 정보가 없거나 시간이 지났어요. 처음부터 다시 해 주세요.');
  const body: OAuthPendingResponse = { provider: p.provider, email: p.email, emailVerified: p.emailVerified, name: p.name };
  res.json(body);
});

/** 개발·테스트 전용: 실제 서비스 대신 프로필을 골라 돌아가는 화면 */
oauthRouter.get('/dev/authorize', (req, res) => {
  if (!devOAuthEnabled()) throw new HttpError(404, 'NOT_FOUND', '찾을 수 없어요.');
  if (req.query.redirect_uri !== callbackUrl('dev')) throw new HttpError(400, 'BAD_REDIRECT', '돌아갈 주소가 올바르지 않아요.');
  const state = String(req.query.state ?? '');
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>개발용 간편 로그인</title>
<body style="font-family:sans-serif;max-width:420px;margin:40px auto;padding:0 16px">
<h1 style="font-size:20px">개발용 간편 로그인</h1>
<p style="color:#666;font-size:14px">실제 서비스 대신 쓰는 테스트 화면이에요 (개발 환경에서만 보여요).</p>
<form id="f" style="display:flex;flex-direction:column;gap:10px">
<label>고유 ID <input name="id" required value="dev-user"></label>
<label>이메일 <input name="email" type="email" value="dev-user@example.test"></label>
<label><input name="verified" type="checkbox" checked> 이메일 확인됨</label>
<label>이름 <input name="name" value="개발 사용자"></label>
<button>로그인</button>
<button type="button" id="cancel">취소</button>
</form>
<script>
const back = ${JSON.stringify(callbackUrl('dev'))}, state = ${JSON.stringify(esc(state))};
document.getElementById('f').onsubmit = (e) => { e.preventDefault(); const d = new FormData(e.target);
  const code = btoa(unescape(encodeURIComponent(JSON.stringify({ id: d.get('id'), email: d.get('email') || null, emailVerified: d.get('verified') === 'on', name: d.get('name') || null })))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
  location.href = back + '?code=' + code + '&state=' + encodeURIComponent(state); };
document.getElementById('cancel').onclick = () => { location.href = back + '?error=access_denied&state=' + encodeURIComponent(state); };
</script>`);
});

oauthRouter.get('/:provider/start', (req, res) => {
  const provider = req.params.provider;
  if (!isProvider(provider)) throw new HttpError(404, 'NOT_FOUND', '찾을 수 없어요.');
  const mode = req.query.mode === 'link' ? 'link' : 'login';
  const next = safeNext(req.query.next);
  if (mode === 'link' && !req.user) return toWeb(res, '/login');
  let redirect;
  try {
    redirect = authorizeRedirect(provider);
  } catch (e) {
    if (e instanceof OAuthError) return toWeb(res, `${mode === 'link' ? '/settings' : '/login'}?oauth_error=${e.code}`);
    throw e;
  }
  const flow: Flow = { provider, state: redirect.state, verifier: redirect.verifier, mode, next, linkUserId: mode === 'link' ? req.user!.id : undefined };
  res.cookie(FLOW_COOKIE, sealCookie(flow, FLOW_TTL), cookieOpts(FLOW_TTL));
  res.redirect(302, redirect.url);
});

oauthRouter.get('/:provider/callback', async (req, res) => {
  const provider = req.params.provider;
  const flow = openCookie<Flow>(req.cookies?.[FLOW_COOKIE]);
  res.clearCookie(FLOW_COOKIE, { path: COOKIE_PATH });
  const fail = (code: string) => toWeb(res, `${flow?.mode === 'link' ? '/settings' : '/login'}?oauth_error=${code}${isProvider(provider) ? `&provider=${provider}` : ''}`);

  if (!isProvider(provider) || !flow || flow.provider !== provider || typeof req.query.state !== 'string' || req.query.state !== flow.state) return fail('failed');
  if (req.query.error) return fail('cancelled');
  if (typeof req.query.code !== 'string') return fail('failed');

  let profile: OAuthProfile;
  try {
    profile = await providerConfig(provider).exchange(req.query.code, flow.verifier, callbackUrl(provider), flow.state);
  } catch (e) {
    console.error(`간편 로그인 실패 (${provider})`, e instanceof Error ? e.message : e);
    return fail(e instanceof OAuthError ? e.code : 'failed');
  }

  const existing = await prisma.oAuthAccount.findUnique({ where: { provider_providerUserId: { provider, providerUserId: profile.id } } });

  // 설정에서 "연결하기"
  if (flow.mode === 'link') {
    const me = req.user;
    if (!me || me.id !== flow.linkUserId) return fail('failed');
    if (existing && existing.userId !== me.id) return fail('already_linked');
    if (!existing) {
      try {
        await prisma.oAuthAccount.create({ data: { userId: me.id, provider, providerUserId: profile.id, email: profile.email } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return fail('provider_taken');
        throw e;
      }
    }
    return toWeb(res, `/settings?oauth_linked=${provider}`);
  }

  // 이미 연결된 계정 → 로그인
  if (existing) {
    await startSession(req, res, existing.userId);
    return toWeb(res, flow.next);
  }
  // 같은 이메일로 이미 가입한 사람이 있으면 합치지 않고 안내한다
  if (profile.email && (await prisma.user.findUnique({ where: { email: profile.email }, select: { id: true } }))) return fail('email_exists');

  // 처음 온 사람 → 동의 화면으로
  const pending: Pending = { ...profile, provider, next: flow.next };
  res.cookie(PENDING_COOKIE, sealCookie(pending, PENDING_TTL), cookieOpts(PENDING_TTL));
  return toWeb(res, '/signup/social');
});

async function startSession(req: Request, res: Response, userId: string) {
  // 기존 세션을 재사용하지 않고 새로 (세션 고정 공격 방지)
  if (req.sessionToken) await destroySession(req.sessionToken);
  await purgeExpiredSessions(userId);
  const { token, expiresAt } = await createSession(userId);
  setSessionCookie(res, token, expiresAt);
}

/** 동의 화면에서 "가입하기" */
oauthRouter.post('/complete', async (req, res) => {
  const pending = openCookie<Pending>(req.cookies?.[PENDING_COOKIE]);
  if (!pending) throw new HttpError(400, 'NO_PENDING', '간편 가입 정보가 없거나 시간이 지났어요. 처음부터 다시 해 주세요.');
  const input = parseBody(CompleteOAuthSignupInput, req.body);
  // 서비스가 확인해 준 이메일은 바꿀 수 없다. 아니면 입력한 이메일(없으면 서비스가 준 것)
  const email = pending.emailVerified && pending.email ? pending.email : (input.email ?? pending.email);
  if (!email) throw new HttpError(400, 'VALIDATION', '이메일을 입력해 주세요.', 'email');
  const verified = pending.emailVerified && email === pending.email;

  let userId: string;
  try {
    const user = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email,
          passwordHash: null,
          displayName: input.displayName ?? pending.name?.slice(0, 40) ?? null,
          termsVersion: LEGAL_VERSION,
          termsAgreedAt: new Date(),
          emailVerifiedAt: verified ? new Date() : null
        }
      });
      await tx.oAuthAccount.create({ data: { userId: u.id, provider: pending.provider, providerUserId: pending.id, email: pending.email } });
      return u;
    });
    userId = user.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const target = String((e.meta as { target?: unknown } | undefined)?.target ?? '');
      if (target.includes('email')) throw new HttpError(409, 'EMAIL_TAKEN', '이미 가입된 이메일이에요. 그 계정으로 로그인한 뒤 설정에서 연결해 주세요.', 'email');
      throw new HttpError(409, 'ALREADY_LINKED', '이미 가입된 간편 로그인이에요. 로그인 화면에서 다시 시도해 주세요.');
    }
    throw e;
  }
  res.clearCookie(PENDING_COOKIE, { path: COOKIE_PATH });
  await startSession(req, res, userId);
  if (!verified) await sendVerifyMail(userId, email).catch((e: unknown) => console.error('인증 메일 실패', e));
  const body: AuthResponse & { next: string } = { user: await authUserById(userId), next: pending.next };
  res.status(201).json(body);
});

/** 연결 해제. 비밀번호가 없고 이게 마지막 간편 로그인이면 막는다 (로그인할 방법이 없어진다) */
oauthRouter.delete('/:provider', requireAuth, async (req, res) => {
  const user = currentUser(req);
  const provider = req.params.provider;
  if (!isProvider(provider)) throw new HttpError(404, 'NOT_FOUND', '찾을 수 없어요.');
  if (!user.oauthProviders.includes(provider)) throw new HttpError(404, 'NOT_LINKED', '연결돼 있지 않아요.');
  if (!user.hasPassword && user.oauthProviders.length <= 1) {
    throw new HttpError(400, 'LAST_LOGIN_METHOD', '마지막 로그인 방법이라 해제할 수 없어요. 먼저 비밀번호를 만들거나 다른 간편 로그인을 연결해 주세요.');
  }
  await prisma.oAuthAccount.delete({ where: { userId_provider: { userId: user.id, provider } } });
  const body: AuthResponse = { user: await authUserById(user.id) };
  res.json(body);
});
