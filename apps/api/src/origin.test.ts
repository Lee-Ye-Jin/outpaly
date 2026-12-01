// 개발 중 LAN 출처 허용 규칙 확인

import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from './app.ts';

const app = createApp();
const post = (origin: string) => request(app).post('/api/auth/login').set('Origin', origin).send({});

describe('checkOrigin (production 이 아닐 때)', () => {
  it('같은 포트의 사설망 IP 출처는 통과한다', async () => {
    expect((await post('http://192.168.0.12:5173')).body.error?.code).not.toBe('BAD_ORIGIN');
    expect((await post('http://localhost:5173')).body.error?.code).not.toBe('BAD_ORIGIN');
  });

  it('공개 호스트나 다른 포트는 거절한다', async () => {
    expect((await post('http://evil.example.com:5173')).status).toBe(403);
    expect((await post('http://192.168.0.12:9999')).status).toBe(403);
    expect((await post('https://192.168.0.12:5173')).status).toBe(403);
  });
});
