// 내 디자인 템플릿: 저장·목록·삭제, 내용 제외, 지운 이미지 처리, 다른 사용자 차단

import { afterAll, describe, expect, it } from 'vitest';
import { createDefaultSettings } from '@outpaly/shared';
import { createApp } from './app.ts';
import { prisma } from './lib/prisma.ts';
import { makeImage, signedInAgent, uploadAsset } from '../test/helpers.ts';

const app = createApp();
afterAll(() => prisma.$disconnect());

describe('디자인 템플릿', () => {
  it('저장하면 가사 줄·제목 글자는 빠지고, 목록에 최근 것부터 나오고, 지울 수 있다', async () => {
    const { agent } = await signedInAgent(app);
    const s = createDefaultSettings('내 노래', 'lyrics');
    s.lyricsLayer.lines = [{ time: 1, text: '가사', pronunciation: '', translation: '' }];
    s.background.color = '#ABCDEF';
    const a = await agent.post('/api/templates').send({ name: '  밤 분위기 ', settings: s });
    expect(a.status).toBe(201);
    expect(a.body.template).toMatchObject({ name: '밤 분위기', kind: 'lyrics' });
    expect(a.body.template.settings.lyricsLayer.lines).toEqual([]);
    expect(a.body.template.settings.titleLayer.text).toBe('');
    expect(a.body.template.settings.background.color).toBe('#ABCDEF');
    await agent
      .post('/api/templates')
      .send({ name: '둘째', settings: createDefaultSettings('x') })
      .expect(201);

    const list = (await agent.get('/api/templates')).body.templates;
    expect(list.map((t: { name: string }) => t.name)).toEqual(['둘째', '밤 분위기']);
    await agent.delete(`/api/templates/${a.body.template.id}`).expect(204);
    expect((await agent.get('/api/templates')).body.templates).toHaveLength(1);
    expect((await agent.post('/api/templates').send({ name: ' ', settings: s })).status).toBe(400);
  });

  it('배경 이미지를 지우면 목록에서 단색으로 바뀌고, 남의 이미지·남의 템플릿은 쓸 수 없다', async () => {
    const { agent } = await signedInAgent(app);
    const other = await signedInAgent(app);
    const img = (await uploadAsset(agent, await makeImage('png', 64, 36), 'image/png')).body.asset;
    const s = createDefaultSettings('x');
    s.background.assetId = img.id;
    const t = (await agent.post('/api/templates').send({ name: '이미지', settings: s }).expect(201)).body.template;
    expect(t.settings.background.assetId).toBe(img.id);
    await agent.delete(`/api/assets/${img.id}`).expect(204);
    expect((await agent.get('/api/templates')).body.templates[0].settings.background.assetId).toBeNull();

    const theirs = (await uploadAsset(other.agent, await makeImage('png', 64, 36), 'image/png')).body.asset;
    const s2 = createDefaultSettings('x');
    s2.background.assetId = theirs.id;
    expect((await agent.post('/api/templates').send({ name: '남의 것', settings: s2 })).status).toBe(400);
    expect((await other.agent.delete(`/api/templates/${t.id}`)).status).toBe(404);
    expect((await other.agent.get('/api/templates')).body.templates).toEqual([]);
  });
});
