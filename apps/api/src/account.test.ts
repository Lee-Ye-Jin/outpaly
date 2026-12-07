// 계정 설정: 이름 바꾸기 · 비밀번호 바꾸기 · 탈퇴(데이터와 파일 모두 삭제)

import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { LocalFileStore } from '@outpaly/storage';
import { createApp } from './app.ts';
import { env } from './config/env.ts';
import { MP3_2S, makeImage, signedInAgent, uploadAsset, uploadTrack } from '../test/helpers.ts';

const app = createApp();
const prisma = new PrismaClient();
const files = new LocalFileStore(env.STORAGE_DIR);
const PASSWORD = 'correct horse battery';

describe('계정 설정', () => {
  it('이름을 바꾸고 지울 수 있다', async () => {
    const { agent } = await signedInAgent(app);
    expect((await agent.patch('/api/auth/me').send({ displayName: '  새 이름  ' }).expect(200)).body.user.displayName).toBe('새 이름');
    expect((await agent.get('/api/auth/me')).body.user.displayName).toBe('새 이름');
    expect((await agent.patch('/api/auth/me').send({ displayName: '' }).expect(200)).body.user.displayName).toBeNull();
    expect((await agent.patch('/api/auth/me').send({ displayName: 'x'.repeat(41) })).status).toBe(400);
  });

  it('비밀번호: 지금 비밀번호가 맞아야 바뀌고, 다른 기기의 로그인은 끝난다 (이 기기는 유지)', async () => {
    const { agent, email } = await signedInAgent(app);
    const other = request.agent(app);
    await other.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);

    const wrong = await agent.post('/api/auth/password').send({ currentPassword: 'nope nope nope', newPassword: 'brand new pass 1' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.field).toBe('currentPassword');
    expect((await agent.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(400);
    expect((await agent.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);

    await agent.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'brand new pass 1' }).expect(204);
    expect((await agent.get('/api/auth/me')).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: 'brand new pass 1' })).status).toBe(200);
  });

  it('탈퇴: 비밀번호와 확인 문구가 맞아야 하고, 계정·프로젝트·음원·이미지와 파일이 모두 지워진다', async () => {
    const { agent, email, userId } = await signedInAgent(app);
    const track = (await uploadTrack(agent, MP3_2S, 'audio/mpeg', 'a.mp3')).body.track;
    const asset = (await uploadAsset(agent, await makeImage('png', 64, 64), 'image/png')).body.asset;
    const project = (await agent.post('/api/projects').send({ title: '지울 프로젝트' }).expect(201)).body.project;
    await agent.post(`/api/projects/${project.id}/tracks`).send({ trackIds: [track.id] }).expect(201);
    const keys = [
      (await prisma.track.findUniqueOrThrow({ where: { id: track.id } })).storageKey,
      (await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).storageKey
    ];
    for (const k of keys) expect(await files.stat(k)).not.toBeNull();

    expect((await agent.delete('/api/auth/me').send({ password: PASSWORD, confirm: '네' })).status).toBe(400);
    expect((await agent.delete('/api/auth/me').send({ password: 'wrong password', confirm: '탈퇴' })).status).toBe(400);
    expect(await prisma.user.findUnique({ where: { id: userId } })).not.toBeNull();

    await agent.delete('/api/auth/me').send({ password: PASSWORD, confirm: '탈퇴' }).expect(204);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect(await prisma.user.findUnique({ where: { id: userId } })).toBeNull();
    expect(await prisma.project.count({ where: { userId } })).toBe(0);
    expect(await prisma.track.count({ where: { userId } })).toBe(0);
    for (const k of keys) expect(await files.stat(k)).toBeNull();
    // 같은 이메일로 다시 가입할 수 있다
    expect((await request(app).post('/api/auth/register').send({email, password: PASSWORD, agreeTerms: true, agreePrivacy: true, agreeAge: true })).status).toBe(201);
  });

  it('로그인하지 않으면 401', async () => {
    expect((await request(app).patch('/api/auth/me').send({ displayName: 'x' })).status).toBe(401);
    expect((await request(app).delete('/api/auth/me').send({ password: PASSWORD, confirm: '탈퇴' })).status).toBe(401);
  });
});
