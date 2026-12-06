// 업로드 권리 동의: 동의 전에는 음원·이미지·영상 업로드와 링크 가져오기가 막힌다

import { describe, expect, it } from 'vitest';
import { UPLOAD_CONSENT_VERSION } from '@outpaly/shared';
import { createApp } from './app.ts';
import { MP3_2S, signedInAgent, uploadTrack } from '../test/helpers.ts';

const app = createApp();

describe('업로드 권리 동의', () => {
  it('가입 직후에는 동의 전 상태이고, 업로드 주소 발급·링크 가져오기가 403', async () => {
    const { agent } = await signedInAgent(app, 'user', { consent: false });
    expect((await agent.get('/api/auth/me')).body.user.uploadConsent).toBe(false);

    const track = await agent.post('/api/tracks/upload-url').send({ filename: 'a.mp3', mimeType: 'audio/mpeg', sizeBytes: 1000 });
    expect(track.status).toBe(403);
    expect(track.body.error.code).toBe('UPLOAD_CONSENT_REQUIRED');
    expect((await agent.post('/api/tracks/import-url').send({ url: 'https://example.com/a.mp3' })).status).toBe(403);
    expect((await agent.post('/api/assets/upload-url').send({ filename: 'a.png', mimeType: 'image/png', sizeBytes: 1000 })).status).toBe(403);
  });

  it('동의하면 기록되고 업로드할 수 있다. 다른 버전 문구에는 동의할 수 없다', async () => {
    const { agent, userId } = await signedInAgent(app, 'user', { consent: false });
    expect((await agent.post('/api/auth/upload-consent').send({ version: UPLOAD_CONSENT_VERSION + 1 })).status).toBe(400);

    const res = await agent.post('/api/auth/upload-consent').send({ version: UPLOAD_CONSENT_VERSION }).expect(200);
    expect(res.body.user).toMatchObject({ id: userId, uploadConsent: true });
    expect((await agent.get('/api/auth/me')).body.user.uploadConsent).toBe(true);
    expect((await uploadTrack(agent, MP3_2S, 'audio/mpeg', 'a.mp3')).status).toBe(201);
  });

  it('로그인하지 않으면 동의할 수 없다', async () => {
    const { default: request } = await import('supertest');
    expect((await request(app).post('/api/auth/upload-consent').send({ version: UPLOAD_CONSENT_VERSION })).status).toBe(401);
  });
});
