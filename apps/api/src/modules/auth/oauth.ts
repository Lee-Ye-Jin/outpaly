// 간편 로그인(OAuth 2.0 Authorization Code) — 구글 · 카카오 · 네이버, 개발·테스트용 dev.
// - 서버가 code 를 받아 토큰으로 바꾸고, 그 서비스의 "고유 ID·이메일·이름"만 읽는다 (그 서비스의 비밀번호는 알 수 없다)
// - 위조 방지: state 를 서명된 쿠키에 넣어 두고 돌아왔을 때 비교한다. 구글은 PKCE(S256)도 쓴다
// - dev 제공자는 개발·테스트에서만 켜진다 (운영에서는 절대 안 보인다): 실제 서비스 없이 전체 흐름을 시험하는 가짜 로그인

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { OAuthProvider } from '@outpaly/shared';
import { env } from '../../config/env.ts';

export class OAuthError extends Error {
  constructor(
    public code: 'cancelled' | 'failed' | 'not_configured',
    message: string
  ) {
    super(message);
  }
}

export interface OAuthProfile {
  /** 그 서비스의 고유 ID */
  id: string;
  email: string | null;
  /** 그 서비스가 이메일 소유를 확인해 줬는가 */
  emailVerified: boolean;
  name: string | null;
}

interface ProviderConfig {
  clientId: string;
  clientSecret?: string;
  authorizeUrl: string;
  scope?: string;
  pkce: boolean;
  extraAuthParams?: Record<string, string>;
  exchange(code: string, verifier: string | undefined, redirectUri: string, state: string): Promise<OAuthProfile>;
}

export const devOAuthEnabled = () => env.NODE_ENV !== 'production';
export const callbackUrl = (p: OAuthProvider) => `${env.WEB_ORIGIN}/api/auth/oauth/${p}/callback`;

async function json(res: Response, what: string): Promise<Record<string, unknown>> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) throw new OAuthError('failed', `${what} 실패 (${res.status})`);
  return body;
}
const form = (data: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(data).filter((e): e is [string, string] => typeof e[1] === 'string'));
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const TIMEOUT = () => AbortSignal.timeout(10_000);

function google(): ProviderConfig | null {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  return {
    clientId,
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    scope: 'openid email profile',
    pkce: true,
    extraAuthParams: { prompt: 'select_account' },
    async exchange(code, verifier, redirectUri) {
      const token = await json(
        await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret, code_verifier: verifier }),
          signal: TIMEOUT()
        }),
        '구글 토큰'
      );
      const me = await json(
        await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${str(token.access_token)}` }, signal: TIMEOUT() }),
        '구글 사용자 정보'
      );
      const id = str(me.sub);
      if (!id) throw new OAuthError('failed', '구글 사용자 정보가 올바르지 않아요.');
      return { id, email: str(me.email)?.toLowerCase() ?? null, emailVerified: me.email_verified === true, name: str(me.name) };
    }
  };
}

function kakao(): ProviderConfig | null {
  if (!env.KAKAO_CLIENT_ID) return null;
  const clientId = env.KAKAO_CLIENT_ID;
  return {
    clientId,
    authorizeUrl: 'https://kauth.kakao.com/oauth/authorize',
    pkce: false,
    async exchange(code, _v, redirectUri) {
      const token = await json(
        await fetch('https://kauth.kakao.com/oauth/token', {
          method: 'POST',
          body: form({ grant_type: 'authorization_code', client_id: clientId, client_secret: env.KAKAO_CLIENT_SECRET, redirect_uri: redirectUri, code }),
          signal: TIMEOUT()
        }),
        '카카오 토큰'
      );
      const me = await json(
        await fetch('https://kapi.kakao.com/v2/user/me', { headers: { Authorization: `Bearer ${str(token.access_token)}` }, signal: TIMEOUT() }),
        '카카오 사용자 정보'
      );
      const id = typeof me.id === 'number' || typeof me.id === 'string' ? String(me.id) : null;
      if (!id) throw new OAuthError('failed', '카카오 사용자 정보가 올바르지 않아요.');
      const account = (me.kakao_account ?? {}) as Record<string, unknown>;
      const profile = (account.profile ?? {}) as Record<string, unknown>;
      const email = str(account.email)?.toLowerCase() ?? null;
      // 카카오 이메일은 "유효하고 인증된" 경우만 확인된 이메일로 본다 (비즈 앱에서만 이메일을 준다)
      return { id, email, emailVerified: !!email && account.is_email_valid === true && account.is_email_verified === true, name: str(profile.nickname) };
    }
  };
}

function naver(): ProviderConfig | null {
  if (!env.NAVER_CLIENT_ID || !env.NAVER_CLIENT_SECRET) return null;
  const clientId = env.NAVER_CLIENT_ID;
  const clientSecret = env.NAVER_CLIENT_SECRET;
  return {
    clientId,
    authorizeUrl: 'https://nid.naver.com/oauth2.0/authorize',
    pkce: false,
    async exchange(code, _v, _redirectUri, state) {
      const token = await json(
        await fetch('https://nid.naver.com/oauth2.0/token', {
          method: 'POST',
          body: form({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code, state }),
          signal: TIMEOUT()
        }),
        '네이버 토큰'
      );
      if (!str(token.access_token)) throw new OAuthError('failed', '네이버 로그인을 마치지 못했어요.');
      const me = await json(
        await fetch('https://openapi.naver.com/v1/nid/me', { headers: { Authorization: `Bearer ${str(token.access_token)}` }, signal: TIMEOUT() }),
        '네이버 사용자 정보'
      );
      const r = (me.response ?? {}) as Record<string, unknown>;
      const id = str(r.id);
      if (!id) throw new OAuthError('failed', '네이버 사용자 정보가 올바르지 않아요.');
      // 네이버가 주는 이메일은 연락처 이메일이라 확인된 이메일로 보지 않는다 (인증 메일을 따로 보낸다)
      return { id, email: str(r.email)?.toLowerCase() ?? null, emailVerified: false, name: str(r.name) ?? str(r.nickname) };
    }
  };
}

/** 개발·테스트용 가짜 로그인: code 안에 프로필을 그대로 담는다 */
function dev(): ProviderConfig | null {
  if (!devOAuthEnabled()) return null;
  return {
    clientId: 'dev',
    authorizeUrl: `${env.WEB_ORIGIN}/api/auth/oauth/dev/authorize`,
    pkce: true,
    async exchange(code) {
      try {
        const p = JSON.parse(Buffer.from(code, 'base64url').toString()) as Partial<OAuthProfile>;
        if (!p.id) throw new Error('no id');
        return { id: String(p.id), email: p.email ? String(p.email).toLowerCase() : null, emailVerified: !!p.emailVerified, name: p.name ? String(p.name) : null };
      } catch {
        throw new OAuthError('failed', '개발용 로그인 정보가 올바르지 않아요.');
      }
    }
  };
}

const FACTORIES: Record<OAuthProvider, () => ProviderConfig | null> = { google, kakao, naver, dev };

export function providerConfig(p: OAuthProvider): ProviderConfig {
  const c = FACTORIES[p]();
  if (!c) throw new OAuthError('not_configured', '아직 설정되지 않은 간편 로그인이에요.');
  return c;
}

export const enabledProviders = (): OAuthProvider[] => (Object.keys(FACTORIES) as OAuthProvider[]).filter((p) => FACTORIES[p]() !== null);

/** 로그인 화면으로 보낼 주소와 함께 저장해 둘 값 (state · PKCE verifier) */
export function authorizeRedirect(p: OAuthProvider): { url: string; state: string; verifier?: string } {
  const c = providerConfig(p);
  const state = randomBytes(24).toString('base64url');
  const verifier = c.pkce ? randomBytes(32).toString('base64url') : undefined;
  const params = new URLSearchParams({ response_type: 'code', client_id: c.clientId, redirect_uri: callbackUrl(p), state, ...(c.scope ? { scope: c.scope } : {}), ...c.extraAuthParams });
  if (verifier) {
    params.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
    params.set('code_challenge_method', 'S256');
  }
  return { url: `${c.authorizeUrl}?${params}`, state, verifier };
}

// ---------- 서명된 쿠키 (흐름 중간 상태 · 가입 대기 정보) ----------
// 값은 브라우저에 있지만 서버 비밀 키로 서명해서 고치면 버린다. 만료 시각도 함께 서명한다

const sign = (data: string) => createHmac('sha256', env.STORAGE_SECRET).update(`oauth:${data}`).digest('base64url');

export function sealCookie(value: object, ttlMs: number): string {
  const data = Buffer.from(JSON.stringify({ v: value, exp: Date.now() + ttlMs })).toString('base64url');
  return `${data}.${sign(data)}`;
}

export function openCookie<T>(raw: unknown): T | null {
  if (typeof raw !== 'string') return null;
  const [data, sig] = raw.split('.');
  if (!data || !sig) return null;
  const expected = Buffer.from(sign(data));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString()) as { v: T; exp: number };
    return parsed.exp > Date.now() ? parsed.v : null;
  } catch {
    return null;
  }
}
