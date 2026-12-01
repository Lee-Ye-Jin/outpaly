import type { RequestHandler } from 'express';
import { env } from '../config/env.ts';
import { HttpError } from './error.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

const LAN_HOST = /^(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/;

/**
 * 허용하는 출처인지. WEB_ORIGIN 과 정확히 같으면 항상 허용한다.
 * 개발 중에는 핸드폰 등에서 http://<PC의 사설 IP>:5173 으로 접속하므로,
 * production 이 아닐 때만 같은 포트의 localhost / 사설망 IPv4(http) 출처도 허용한다.
 */
export function isAllowedOrigin(origin: string): boolean {
  if (origin === env.WEB_ORIGIN) return true;
  if (env.NODE_ENV === 'production') return false;
  try {
    const o = new URL(origin);
    const web = new URL(env.WEB_ORIGIN);
    return o.protocol === 'http:' && o.origin === origin && o.port === web.port && LAN_HOST.test(o.hostname);
  } catch {
    return false;
  }
}

/**
 * CSRF 방어 (SameSite=Lax 쿠키에 더해).
 * 데이터를 바꾸는 요청에 다른 사이트의 Origin 이 붙어 있으면 거절한다.
 * Origin 이 없는 요청(서버 간 호출, curl)은 쿠키를 자동으로 싣지 않으므로 통과시킨다.
 */
export const checkOrigin: RequestHandler = (req, _res, next) => {
  if (SAFE.has(req.method)) return next();
  const origin = req.get('origin');
  if (origin && !isAllowedOrigin(origin)) {
    throw new HttpError(403, 'BAD_ORIGIN', '허용되지 않은 출처의 요청이에요.');
  }
  next();
};
