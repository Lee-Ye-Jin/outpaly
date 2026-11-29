// 휴지통 · 저장 용량

import { afterAll, describe, expect, it } from 'vitest';
import { purgeExpired } from '@outpaly/trash';
import { createApp } from './app.ts';
import { prisma } from './lib/prisma.ts';
import { storage } from './lib/storage/index.ts';
import { makeImage, makeWav, signedInAgent, uploadAsset, uploadTrack } from '../test/helpers.ts';

const app = createApp();
afterAll(() => prisma.$disconnect());

type Agent = Awaited<ReturnType<typeof signedInAgent>>['agent'];
const DAY = 24 * 60 * 60 * 1000;

async function projectWith(agent: Agent, title = '휴지통 테스트') {
  const projectId = (await agent.post('/api/projects').send({ title })).body.project.id as string;
  const track = (await uploadTrack(agent, makeWav(2), 'audio/wav', '곡.wav')).body.track;
  await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [track.id] }).expect(201);
  const asset = (await uploadAsset(agent, await makeImage('png', 64, 36), 'image/png')).body.asset;
  const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
  await agent
    .patch(`/api/projects/${projectId}`)
    .send({ settings: { ...p.settings, background: { ...p.settings.background, assetId: asset.id } } })
    .expect(200);
  return { projectId, trackId: track.id as string, assetId: asset.id as string };
}

describe('휴지통으로 · 복원', () => {
  it('지운 프로젝트는 목록·편집기에서 사라지고 휴지통에 30일 뒤 삭제 예정으로 보인다. 복원하면 돌아온다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWith(agent);
    await agent.delete(`/api/projects/${projectId}`).expect(204);

    expect((await agent.get('/api/projects')).body.projects).toEqual([]);
    expect((await agent.get(`/api/projects/${projectId}`)).status).toBe(404);
    expect((await agent.patch(`/api/projects/${projectId}`).send({ title: 'x' })).status).toBe(404);
    expect((await agent.post('/api/renders').send({ projectId })).status).toBe(404);

    const trash = (await agent.get('/api/trash')).body;
    expect(trash.projects).toHaveLength(1);
    const item = trash.projects[0];
    expect(item).toMatchObject({ id: projectId, title: '휴지통 테스트', trackCount: 1 });
    expect(new Date(item.purgeAt).getTime() - new Date(item.deletedAt).getTime()).toBe(30 * DAY);

    await agent.post(`/api/trash/projects/${projectId}/restore`).expect(204);
    expect((await agent.get(`/api/projects/${projectId}`)).status).toBe(200);
    expect((await agent.get('/api/trash')).body.projects).toEqual([]);
  });

  it('프로젝트를 복원하면 그 프로젝트가 쓰던 음원·배경 이미지도 휴지통에서 함께 돌아온다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId, trackId, assetId } = await projectWith(agent);
    await agent.delete(`/api/projects/${projectId}`).expect(204);
    // 프로젝트가 휴지통에 있으니 그 음원·이미지도 휴지통에 넣을 수 있다
    await agent.delete(`/api/tracks/${trackId}`).expect(204);
    await agent.delete(`/api/assets/${assetId}`).expect(204);
    expect((await agent.get('/api/tracks')).body.tracks).toEqual([]);

    await agent.post(`/api/trash/projects/${projectId}/restore`).expect(204);
    expect((await agent.get('/api/tracks')).body.tracks.map((t: { id: string }) => t.id)).toEqual([trackId]);
    expect((await agent.get('/api/assets')).body.assets.map((a: { id: string }) => a.id)).toEqual([assetId]);
    // 복원된 프로젝트는 바로 렌더할 수 있다 (휴지통 파일을 쓰지 않으므로)
    const r = await agent.post('/api/renders').send({ projectId });
    expect(r.status).toBe(201);
    await agent.post(`/api/renders/${r.body.render.id}/cancel`).expect(200);
  });

  it('휴지통의 음원은 프로젝트에 넣을 수도, 재생할 수도 없다. 복원하면 다시 쓸 수 있다', async () => {
    const { agent } = await signedInAgent(app);
    const track = (await uploadTrack(agent, makeWav(2), 'audio/wav', 'a.wav')).body.track;
    const projectId = (await agent.post('/api/projects').send({ title: 'p' })).body.project.id;
    await agent.delete(`/api/tracks/${track.id}`).expect(204);
    expect((await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [track.id] })).status).toBe(404);
    expect((await agent.get(`/api/tracks/${track.id}/stream`)).status).toBe(404);
    await agent.post(`/api/trash/tracks/${track.id}/restore`).expect(204);
    expect((await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [track.id] })).status).toBe(201);
  });
});

describe('영구 삭제', () => {
  it('휴지통의 프로젝트가 쓰는 음원은 영구 삭제할 수 없고, 휴지통 비우기는 프로젝트부터 지워서 모두 비운다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId, trackId, assetId } = await projectWith(agent);
    const keys = await Promise.all([
      prisma.track.findUniqueOrThrow({ where: { id: trackId } }).then((t) => t.storageKey),
      prisma.asset.findUniqueOrThrow({ where: { id: assetId } }).then((a) => a.storageKey)
    ]);
    await agent.delete(`/api/projects/${projectId}`).expect(204);
    await agent.delete(`/api/tracks/${trackId}`).expect(204);
    await agent.delete(`/api/assets/${assetId}`).expect(204);

    const blocked = await agent.delete(`/api/trash/tracks/${trackId}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('TRACK_IN_USE');
    expect(blocked.body.error.message).toContain('휴지통 테스트');
    expect((await agent.delete(`/api/trash/assets/${assetId}`)).status).toBe(409);

    const emptied = await agent.delete('/api/trash');
    expect(emptied.body).toMatchObject({ purged: 3, skipped: 0 });
    expect(emptied.body.storage.usedBytes).toBe(0);
    expect((await agent.get('/api/trash')).body).toEqual({ projects: [], tracks: [], assets: [] });
    for (const k of keys) expect(await storage.stat(k)).toBeNull();
  });

  it('살아 있는 항목은 휴지통 API 로 영구 삭제할 수 없다 (먼저 휴지통에 넣어야 한다)', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId, trackId } = await projectWith(agent);
    expect((await agent.delete(`/api/trash/projects/${projectId}`)).status).toBe(404);
    expect((await agent.delete(`/api/trash/tracks/${trackId}`)).status).toBe(404);
    expect((await agent.get(`/api/projects/${projectId}`)).status).toBe(200);
  });
});

describe('30일 자동 삭제', () => {
  it('30일 지난 것만 지우고, 아직 기간이 남은 것은 둔다', async () => {
    const { agent } = await signedInAgent(app);
    const old = await projectWith(agent, '오래된 것');
    const recent = await projectWith(agent, '최근 것');
    await agent.delete(`/api/projects/${old.projectId}`).expect(204);
    await agent.delete(`/api/projects/${recent.projectId}`).expect(204);
    await agent.delete(`/api/tracks/${old.trackId}`).expect(204);
    await prisma.project.update({ where: { id: old.projectId }, data: { deletedAt: new Date(Date.now() - 31 * DAY) } });
    await prisma.track.update({ where: { id: old.trackId }, data: { deletedAt: new Date(Date.now() - 31 * DAY) } });
    await prisma.project.update({ where: { id: recent.projectId }, data: { deletedAt: new Date(Date.now() - 10 * DAY) } });

    await purgeExpired(prisma, storage);
    const trash = (await agent.get('/api/trash')).body;
    expect(trash.projects.map((p: { title: string }) => p.title)).toEqual(['최근 것']);
    expect(trash.tracks).toEqual([]); // 오래된 프로젝트가 먼저 지워져서 그 곡도 지울 수 있었다
    expect(await prisma.track.findUnique({ where: { id: old.trackId } })).toBeNull();
  });
});

describe('저장 용량', () => {
  it('용량을 넘기는 업로드는 413, 휴지통도 용량에 포함되고 영구 삭제하면 다시 올릴 수 있다', async () => {
    const { agent, userId } = await signedInAgent(app);
    const wav = makeWav(1.5); // 약 260KB
    await prisma.user.update({ where: { id: userId }, data: { storageQuotaBytes: BigInt(Math.round(wav.length * 1.5)) } });

    const first = (await uploadTrack(agent, wav, 'audio/wav', 'a.wav')).body.track;
    const usage = (await agent.get('/api/usage')).body.storage;
    expect(usage).toMatchObject({ usedBytes: wav.length, trashBytes: 0, quotaBytes: Math.round(wav.length * 1.5) });

    const over = await agent.post('/api/tracks/upload-url').send({ filename: 'b.wav', mimeType: 'audio/wav', sizeBytes: wav.length });
    expect(over.status).toBe(413);
    expect(over.body.error.code).toBe('QUOTA_EXCEEDED');

    // 휴지통에 넣어도 용량은 그대로
    await agent.delete(`/api/tracks/${first.id}`).expect(204);
    expect((await agent.get('/api/usage')).body.storage).toMatchObject({ usedBytes: wav.length, trashBytes: wav.length });
    expect((await agent.post('/api/tracks/upload-url').send({ filename: 'b.wav', mimeType: 'audio/wav', sizeBytes: wav.length })).status).toBe(413);
    expect(over.body.error.message).toContain('휴지통');

    await agent.delete(`/api/trash/tracks/${first.id}`).expect(204);
    expect((await uploadTrack(agent, wav, 'audio/wav', 'b.wav')).status).toBe(201);
  });

  it('업로드 주소를 받은 뒤 실제 파일이 용량을 넘기면 등록하지 않고 파일을 지운다', async () => {
    const { agent, userId } = await signedInAgent(app);
    const wav = makeWav(1.5);
    const target = await agent.post('/api/tracks/upload-url').send({ filename: 'a.wav', mimeType: 'audio/wav', sizeBytes: wav.length });
    await agent.put(target.body.url).set(target.body.headers).send(wav).expect(204);
    await prisma.user.update({ where: { id: userId }, data: { storageQuotaBytes: 1000n } }); // 그 사이 한도가 줄었다
    const res = await agent.post('/api/tracks/complete').send({ key: target.body.key, filename: 'a.wav' });
    expect(res.status).toBe(413);
    expect(await storage.stat(target.body.key)).toBeNull();
  });
});

describe('다른 사용자', () => {
  it('남의 휴지통 항목은 보이지 않고 복원·영구 삭제할 수 없다', async () => {
    const a = await signedInAgent(app, 'a');
    const b = await signedInAgent(app, 'b');
    const { projectId, trackId } = await projectWith(a.agent);
    await a.agent.delete(`/api/projects/${projectId}`).expect(204);

    expect((await b.agent.get('/api/trash')).body.projects).toEqual([]);
    expect((await b.agent.post(`/api/trash/projects/${projectId}/restore`)).status).toBe(404);
    expect((await b.agent.delete(`/api/trash/projects/${projectId}`)).status).toBe(404);
    expect((await b.agent.delete('/api/trash')).body.purged).toBe(0);
    expect((await b.agent.delete(`/api/tracks/${trackId}`)).status).toBe(404);

    expect((await a.agent.get('/api/trash')).body.projects).toHaveLength(1);
  });
});

describe('곡별 배경과 휴지통', () => {
  it('곡 배경으로만 쓰는 이미지도 "사용 중": 휴지통에 넣을 수 없고, 프로젝트를 복원하면 함께 돌아온다', async () => {
    const { agent } = await signedInAgent(app);
    const projectId = (await agent.post('/api/projects').send({ title: '곡 배경' })).body.project.id;
    const track = (await uploadTrack(agent, makeWav(2), 'audio/wav', 'a.wav')).body.track;
    const [pt] = (await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [track.id] })).body.tracks;
    const asset = (await uploadAsset(agent, await makeImage('png', 64, 36), 'image/png')).body.asset;
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    await agent
      .patch(`/api/projects/${projectId}/tracks/${pt.id}`)
      .send({ background: { ...p.settings.background, assetId: asset.id } })
      .expect(200);

    const blocked = await agent.delete(`/api/assets/${asset.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toContain('곡 배경');

    await agent.delete(`/api/projects/${projectId}`).expect(204);
    await agent.delete(`/api/assets/${asset.id}`).expect(204); // 이제 휴지통의 프로젝트만 쓰므로 가능
    expect((await agent.delete(`/api/trash/assets/${asset.id}`)).status).toBe(409); // 영구 삭제는 안 됨
    await agent.post(`/api/trash/projects/${projectId}/restore`).expect(204);
    expect((await agent.get('/api/assets')).body.assets.map((a: { id: string }) => a.id)).toEqual([asset.id]);
  });
});
