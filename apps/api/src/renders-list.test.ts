import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { MP3_2S, signedInAgent, uploadTrack } from '../test/helpers.ts';

const app = createApp();

/** 곡 하나가 든 프로젝트 (렌더 요청이 통과하려면 곡이 있어야 한다) */
async function projectWithTrack(agent: Awaited<ReturnType<typeof signedInAgent>>['agent'], title: string) {
  const projectId = (await agent.post('/api/projects').send({ title })).body.project.id as string;
  const track = (await uploadTrack(agent, MP3_2S, 'audio/mpeg', 'a.mp3')).body.track;
  await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [track.id] }).expect(201);
  return projectId;
}

describe('GET /api/renders', () => {
  it('로그인이 필요해요', async () => {
    const { agent } = await signedInAgent(app);
    await agent.post('/api/auth/logout');
    expect((await agent.get('/api/renders')).status).toBe(401);
  });

  it('내 작업만, 최신순으로, 프로젝트 제목과 함께 준다', async () => {
    const me = await signedInAgent(app, 'me');
    const other = await signedInAgent(app, 'other');
    const p1 = await projectWithTrack(me.agent, '첫 프로젝트');
    const p2 = await projectWithTrack(me.agent, '둘째 프로젝트');
    const p3 = await projectWithTrack(other.agent, '남의 프로젝트');
    const r1 = (await me.agent.post('/api/renders').send({ projectId: p1 }).expect(201)).body.render;
    const r2 = (await me.agent.post('/api/renders').send({ projectId: p2 }).expect(201)).body.render;
    await other.agent.post('/api/renders').send({ projectId: p3 }).expect(201);

    const res = await me.agent.get('/api/renders');
    expect(res.status).toBe(200);
    expect(res.body.renders.map((r: { id: string }) => r.id)).toEqual([r2.id, r1.id]);
    expect(res.body.renders.map((r: { projectTitle: string }) => r.projectTitle)).toEqual(['둘째 프로젝트', '첫 프로젝트']);
    expect(res.body.renders[0]).toMatchObject({ status: 'QUEUED', projectId: p2, output: null });
  });

  it('limit 으로 개수를 줄이고, 범위를 벗어난 값은 1~50 으로 맞춘다', async () => {
    const { agent } = await signedInAgent(app);
    for (const t of ['A', 'B', 'C']) {
      const id = await projectWithTrack(agent, t);
      await agent.post('/api/renders').send({ projectId: id }).expect(201);
    }
    expect((await agent.get('/api/renders?limit=2')).body.renders).toHaveLength(2);
    expect((await agent.get('/api/renders?limit=0')).body.renders).toHaveLength(1);
    expect((await agent.get('/api/renders?limit=999')).body.renders).toHaveLength(3);
    expect((await agent.get('/api/renders')).body.renders).toHaveLength(3);
  });
});
