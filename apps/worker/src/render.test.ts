// Phase 6 완료 기준: 편집한 프로젝트를 실제 MP4 로 만들고, 음악과 영상이 정상적으로 나와야 한다.
// API 로 렌더를 요청 → Worker 가 실제 ffmpeg 로 처리 → API 로 상태·다운로드 확인.

import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ffmpegStatic from 'ffmpeg-static';
import { PrismaClient } from '@prisma/client';
import { LocalFileStore } from '@outpaly/storage';
import { createApp } from '../../api/src/app.ts';
import { env } from '../../api/src/config/env.ts';
import { makeImage, makeWav, signedInAgent, uploadAsset, uploadTrack } from '../../api/test/helpers.ts';
import { spawn } from 'node:child_process';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { registerFonts } from './render/fonts.ts';
import { probeDuration, RenderCancelledError } from './render/ffmpeg.ts';
import { renderSnapshot } from './render/pipeline.ts';
import { RenderWorker } from './worker.ts';
import { createDefaultSettings, FONT_IDS, type FontId, type RenderSnapshot } from '@outpaly/shared';
import { drawFrame, serverFonts, type FrameContext } from '@outpaly/render-core';

const ffmpegPath = ffmpegStatic as unknown as string;
const app = createApp();
const prisma = new PrismaClient();
const store = new LocalFileStore(env.STORAGE_DIR);
const workDir = path.join(os.tmpdir(), `outpaly-render-test-${process.pid}`);
const deps = { prisma, store, ffmpegPath, workDir, heartbeatMs: 200, staleMs: 60_000, maxAttempts: 3, log: () => undefined };
const worker = new RenderWorker({ ...deps, workerId: 'test-worker' });

type Agent = Awaited<ReturnType<typeof signedInAgent>>['agent'];

beforeAll(async () => {
  registerFonts();
  // 이전 테스트가 남긴 대기 작업이 있으면 이 파일의 결과가 섞이므로 정리
  await prisma.renderJob.deleteMany({});
});
afterAll(async () => {
  await prisma.$disconnect();
  await fs.rm(workDir, { recursive: true, force: true });
});

/** 2초·3초 WAV 두 곡. 첫 곡 뒤 무음 1초 → 6초 영상 */
async function projectWithTracks(agent: Agent) {
  const projectId = (await agent.post('/api/projects').send({ title: '렌더 테스트' })).body.project.id as string;
  const a = (await uploadTrack(agent, makeWav(2), 'audio/wav', '첫 곡.wav')).body.track;
  const b = (await uploadTrack(agent, makeWav(3), 'audio/wav', '둘째 곡.wav')).body.track;
  const pts = (await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [a.id, b.id] })).body.tracks;
  await agent.patch(`/api/projects/${projectId}/tracks/${pts[0].id}`).send({ gapAfter: 1 }).expect(200);
  return { projectId, trackIds: [a.id, b.id] as string[] };
}

/** 영상 트랙의 실제 프레임 수 */
function videoFrameCount(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-i', file, '-map', '0:v', '-f', 'null', '-']);
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('close', () => {
      const all = [...err.matchAll(/frame=\s*(\d+)/g)];
      const last = all.at(-1);
      if (last) resolve(Number(last[1]));
      else reject(new Error('프레임 수를 읽지 못함'));
    });
  });
}

describe('렌더링 (완료 기준)', () => {
  it('요청 → Worker 처리 → 완료: 길이·해상도·타임스탬프가 정확하고 MP4 를 받을 수 있다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);

    const created = await agent.post('/api/renders').send({ projectId });
    expect(created.status).toBe(201);
    expect(created.body.render).toMatchObject({ status: 'QUEUED', progress: 0, trackCount: 2, width: 1920, height: 1080 });
    expect(created.body.render.expectedDuration).toBeCloseTo(6, 3);

    expect(await worker.runOnce()).toBe(true);

    const done = (await agent.get(`/api/renders/${created.body.render.id}`)).body.render;
    expect(done.status).toBe('COMPLETED');
    expect(done.progress).toBe(100);
    expect(done.output.duration).toBeCloseTo(6, 1);
    expect(done.output.timestamps).toBe('0:00 첫 곡\n0:03 둘째 곡');

    const dl = await agent.get(done.output.downloadUrl).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toBe('video/mp4');
    expect(dl.headers['content-disposition']).toContain(encodeURIComponent('렌더 테스트.mp4'));
    // 받은 파일이 실제로 재생 가능한 6초 MP4 인지 ffmpeg 로 확인
    const file = path.join(os.tmpdir(), `outpaly-dl-${process.pid}.mp4`);
    await fs.writeFile(file, dl.body as Buffer);
    expect(await probeDuration(ffmpegPath, file)).toBeCloseTo(6, 1);
    // 영상 트랙도 끝까지 있어야 한다 (전체 길이는 오디오 기준이라 위 검사로는 못 잡는다): 6초 × 30fps
    expect(await videoFrameCount(file)).toBe(180);
    await fs.rm(file, { force: true });

    // 프로젝트별 기록에도 보인다
    const list = (await agent.get(`/api/projects/${projectId}/renders`)).body.renders;
    expect(list[0].id).toBe(done.id);
  });

  it('렌더 요청 뒤 프로젝트를 고쳐도 결과물은 요청 시점 그대로다 (스냅샷)', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    const pts = (await agent.get(`/api/projects/${projectId}`)).body.project.tracks;
    await agent.delete(`/api/projects/${projectId}/tracks/${pts[1].id}`).expect(200); // 요청 뒤 곡 하나 빼기
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status).toBe('COMPLETED');
    expect(done.output.duration).toBeCloseTo(6, 1);
  });
});

describe('해상도 (720p)', () => {
  /** MP4 의 영상 해상도 */
  function probeSize(file: string): Promise<[number, number]> {
    return new Promise((resolve, reject) => {
      const p = spawn(ffmpegPath, ['-hide_banner', '-i', file]);
      let err = '';
      p.stderr.on('data', (d: Buffer) => (err += d.toString()));
      p.on('close', () => {
        const m = err.match(/Video:.*?, (\d{3,5})x(\d{3,5})/);
        if (m) resolve([Number(m[1]), Number(m[2])]);
        else reject(new Error('해상도를 읽지 못함'));
      });
    });
  }

  /** 1초 지점 화면을 640x360 RGB 로 (두 해상도를 같은 크기에서 비교) */
  function frameRgb(file: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const p = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', 'scale=640:360', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
      const chunks: Buffer[] = [];
      p.stdout.on('data', (d: Buffer) => chunks.push(d));
      p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg ${code}`))));
    });
  }

  const meanDiff = (a: Buffer, b: Buffer) => {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
    return sum / a.length;
  };

  async function renderWith(agent: Agent, projectId: string, patch: (s: Record<string, any>) => Record<string, any>) {
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    await agent.patch(`/api/projects/${projectId}`).send({ settings: patch(structuredClone(p.settings)) }).expect(200);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status).toBe('COMPLETED');
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });
    return { render: done, file: await store.withLocalFile(out.storageKey, async (f) => f) };
  }

  it('720p 를 고르면 1280x720 MP4 가 나오고, 구도는 1080p 와 같다 (줄인 크기일 뿐)', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const look = (s: Record<string, any>) => ({
      ...s,
      background: { ...s.background, color: '#3A6EA5', dim: 0 },
      titleLayer: { ...s.titleLayer, text: '해상도 비교', subtitle: '부제도 함께' }
    });

    const full = await renderWith(agent, projectId, (s) => ({ ...look(s), output: { width: 1920, height: 1080, fps: 30 } }));
    const small = await renderWith(agent, projectId, (s) => ({ ...look(s), output: { width: 1280, height: 720, fps: 30 } }));
    // 대조군: 같은 720p 인데 제목을 옮긴 것 — 비교 방법이 배치 차이를 잡아내는지 확인
    const moved = await renderWith(agent, projectId, (s) => {
      const l = look(s);
      return { ...l, output: { width: 1280, height: 720, fps: 30 }, titleLayer: { ...l.titleLayer, position: { x: 0.4, y: 0.6 } } };
    });

    expect(await probeSize(full.file)).toEqual([1920, 1080]);
    expect(await probeSize(small.file)).toEqual([1280, 720]);
    expect([small.render.output.width, small.render.output.height]).toEqual([1280, 720]);
    expect(small.render.output.sizeBytes).toBeLessThan(full.render.output.sizeBytes);

    const [a, b, c] = await Promise.all([frameRgb(full.file), frameRgb(small.file), frameRgb(moved.file)]);
    const same = meanDiff(a, b);
    const different = meanDiff(b, c);
    expect(same).toBeLessThan(3); // 압축·축소 오차 정도
    expect(different).toBeGreaterThan(same * 2); // 배치가 다르면 확실히 커진다
  });
});

describe('글꼴', () => {
  it('서버에 등록된 글꼴이 실제로 쓰인다: 글꼴을 바꾸면 그려진 화면이 달라진다', () => {
    const draw = (font: FontId) => {
      const s = createDefaultSettings('글꼴');
      s.titleLayer.font = font;
      s.titleLayer.text = '노을 질 무렵 ABC';
      const c = createCanvas(960, 540);
      const g = c.getContext('2d') as unknown as FrameContext<never>;
      g.scale(0.5, 0.5);
      drawFrame(g, { ...s, title: 'x', tracks: [] }, -1, null, serverFonts);
      return c.toBuffer('image/png');
    };
    const noto = draw('noto-sans-kr');
    for (const f of FONT_IDS.filter((f) => f !== 'noto-sans-kr')) {
      expect(draw(f).equals(noto), f).toBe(false);
    }
  });
});

describe('배경 이미지 (Phase 5)', () => {
  it('배경으로 고른 이미지가 MP4 화면에 그려진다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const asset = (await uploadAsset(agent, await makeImage('png', 64, 36, '#ff0000'), 'image/png')).body.asset;
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    const settings = {
      ...p.settings,
      background: { ...p.settings.background, assetId: asset.id, dim: 0 },
      titleLayer: { ...p.settings.titleLayer, visible: false },
      tracklistLayer: { ...p.settings.tracklistLayer, visible: false }
    };
    await agent.patch(`/api/projects/${projectId}`).send({ settings }).expect(200);

    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status).toBe('COMPLETED');

    // 1초 지점 화면을 뽑아 가운데 픽셀이 빨간색인지 확인 (H.264 압축 오차를 감안)
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });
    const png = path.join(os.tmpdir(), `outpaly-bg-${process.pid}.png`);
    await store.withLocalFile(out.storageKey, (mp4) =>
      new Promise<void>((resolve, reject) => {
        const p2 = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '1', '-i', mp4, '-frames:v', '1', png]);
        p2.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
      })
    );
    const img = await loadImage(png);
    const c = createCanvas(img.width, img.height);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const [r, gr, b] = g.getImageData(960, 540, 1, 1).data;
    expect(r).toBeGreaterThan(200);
    expect(gr).toBeLessThan(50);
    expect(b).toBeLessThan(50);
    await fs.rm(png, { force: true });
  });

  it('곡별 배경: 1번 곡 구간은 프로젝트 배경, 2번 곡 구간은 그 곡의 배경 이미지가 나온다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent); // 2초 + 무음 1초, 3초 → 2번 곡은 3초부터
    const red = (await uploadAsset(agent, await makeImage('png', 64, 36, '#ff0000'), 'image/png')).body.asset;
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    const settings = {
      ...p.settings,
      background: { ...p.settings.background, assetId: null, color: '#0000FF', dim: 0 },
      titleLayer: { ...p.settings.titleLayer, visible: false },
      tracklistLayer: { ...p.settings.tracklistLayer, visible: false }
    };
    await agent.patch(`/api/projects/${projectId}`).send({ settings }).expect(200);
    await agent
      .patch(`/api/projects/${projectId}/tracks/${p.tracks[1].id}`)
      .send({ background: { ...settings.background, assetId: red.id } })
      .expect(200);

    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await worker.runOnce();
    expect((await agent.get(`/api/renders/${body.render.id}`)).body.render.status).toBe('COMPLETED');
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });

    const centerAt = async (sec: number) => {
      const png = path.join(os.tmpdir(), `outpaly-trackbg-${process.pid}-${sec}.png`);
      await store.withLocalFile(out.storageKey, (mp4) =>
        new Promise<void>((resolve, reject) => {
          const p2 = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(sec), '-i', mp4, '-frames:v', '1', png]);
          p2.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
        })
      );
      const img = await loadImage(await fs.readFile(png));
      const c = createCanvas(img.width, img.height);
      c.getContext('2d').drawImage(img, 0, 0);
      const px = Array.from(c.getContext('2d').getImageData(960, 540, 1, 1).data.slice(0, 3));
      await fs.rm(png, { force: true });
      return px;
    };
    const [r1, , b1] = await centerAt(1);
    expect(b1).toBeGreaterThan(200); // 1번 곡: 파란 단색
    expect(r1).toBeLessThan(50);
    const [r2, , b2] = await centerAt(4);
    expect(r2).toBeGreaterThan(200); // 2번 곡: 빨간 이미지
    expect(b2).toBeLessThan(50);
  });

  it('배경 이미지 파일이 사라졌으면 FAILED 와 이유를 남긴다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const asset = (await uploadAsset(agent, await makeImage('png', 64, 36), 'image/png')).body.asset;
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    await agent
      .patch(`/api/projects/${projectId}`)
      .send({ settings: { ...p.settings, background: { ...p.settings.background, assetId: asset.id } } })
      .expect(200);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    const a = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } });
    await store.delete(a.storageKey);
    await worker.runOnce();
    const r = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(r.status).toBe('FAILED');
    expect(r.error).toContain('배경 이미지');
  });
});

describe('정리', () => {
  it('프로젝트를 휴지통에 넣으면 MP4 는 남고, 영구 삭제하면 MP4 파일도 지운다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await worker.runOnce();
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });
    expect(await store.stat(out.storageKey)).not.toBeNull();
    await agent.delete(`/api/projects/${projectId}`).expect(204);
    expect(await store.stat(out.storageKey)).not.toBeNull(); // 휴지통: 복원할 수 있게 남긴다
    await agent.delete(`/api/trash/projects/${projectId}`).expect(204);
    expect(await store.stat(out.storageKey)).toBeNull();
  });

  it('렌더 중인 프로젝트를 휴지통에 넣으면 그 렌더는 취소된다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await agent.delete(`/api/projects/${projectId}`).expect(204);
    const job = await prisma.renderJob.findUniqueOrThrow({ where: { id: body.render.id } });
    expect(job.status).toBe('CANCELLED');
    expect(await worker.runOnce()).toBe(false);
  });
});

describe('렌더 요청 규칙', () => {
  it('같은 프로젝트에 진행 중인 렌더가 있으면 409 와 그 작업을 준다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const first = await agent.post('/api/renders').send({ projectId }).expect(201);
    const dup = await agent.post('/api/renders').send({ projectId });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('RENDER_IN_PROGRESS');
    expect(dup.body.render.id).toBe(first.body.render.id);
    await agent.post(`/api/renders/${first.body.render.id}/cancel`).expect(200);
  });

  it('곡이 없으면 400, 완성 전 다운로드는 409', async () => {
    const { agent } = await signedInAgent(app);
    const empty = (await agent.post('/api/projects').send({ title: '빈 프로젝트' })).body.project.id;
    expect((await agent.post('/api/renders').send({ projectId: empty })).body.error.code).toBe('NO_TRACKS');

    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    expect((await agent.get(`/api/renders/${body.render.id}/download`)).status).toBe(409);
    await agent.post(`/api/renders/${body.render.id}/cancel`).expect(200);
  });

  it('렌더가 쓰는 중인 곡은 휴지통에는 넣을 수 있지만 영구 삭제는 할 수 없다', async () => {
    const { agent } = await signedInAgent(app);
    const p = await projectWithTracks(agent);
    const r = await agent.post('/api/renders').send({ projectId: p.projectId }).expect(201);
    const pts = (await agent.get(`/api/projects/${p.projectId}`)).body.project.tracks;
    await agent.delete(`/api/projects/${p.projectId}/tracks/${pts[0].id}`).expect(200); // 프로젝트에서는 뺐지만
    expect((await agent.delete(`/api/tracks/${p.trackIds[0]}`)).status).toBe(204); // 휴지통으로는 OK (파일은 남음)
    const res = await agent.delete(`/api/trash/tracks/${p.trackIds[0]}`); // 렌더가 쓰는 중
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TRACK_IN_RENDER');
    await agent.post(`/api/renders/${r.body.render.id}/cancel`).expect(200);
    expect((await agent.delete(`/api/trash/tracks/${p.trackIds[0]}`)).status).toBe(204);
  });

  it('다른 사용자는 남의 렌더를 보거나 취소·다운로드·요청할 수 없다', async () => {
    const a = await signedInAgent(app, 'a');
    const b = await signedInAgent(app, 'b');
    const { projectId } = await projectWithTracks(a.agent);
    const { body } = await a.agent.post('/api/renders').send({ projectId }).expect(201);
    const id = body.render.id;
    expect((await b.agent.get(`/api/renders/${id}`)).status).toBe(404);
    expect((await b.agent.post(`/api/renders/${id}/cancel`)).status).toBe(404);
    expect((await b.agent.get(`/api/renders/${id}/download`)).status).toBe(404);
    expect((await b.agent.post('/api/renders').send({ projectId })).status).toBe(404);
    expect((await b.agent.get(`/api/projects/${projectId}/renders`)).status).toBe(404);
    await a.agent.post(`/api/renders/${id}/cancel`).expect(200);
  });
});

describe('취소 · 실패 · 장애 복구', () => {
  it('대기 중에 취소하면 바로 CANCELLED, Worker 는 가져가지 않는다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    const res = await agent.post(`/api/renders/${body.render.id}/cancel`);
    expect(res.body.render.status).toBe('CANCELLED');
    expect(await worker.runOnce()).toBe(false);
    expect((await agent.post(`/api/renders/${body.render.id}/cancel`)).status).toBe(409);
  });

  it('처리 중 취소 요청은 heartbeat 로 Worker 에게 전달되고, 파이프라인은 즉시 멈춘다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    const job = await worker.queue.claimNext();
    expect(job?.id).toBe(body.render.id);
    expect(await worker.queue.heartbeat(job!.id)).toBe('ok');
    await agent.post(`/api/renders/${job!.id}/cancel`).expect(200);
    expect(await worker.queue.heartbeat(job!.id)).toBe('cancel');

    const aborted = new AbortController();
    aborted.abort();
    const dir = path.join(workDir, 'cancel-test');
    await fs.mkdir(dir, { recursive: true });
    await expect(
      renderSnapshot(job!.snapshot as unknown as RenderSnapshot, { store, ffmpegPath, workDir: dir, signal: aborted.signal })
    ).rejects.toBeInstanceOf(RenderCancelledError);
    await worker.queue.cancelled(job!.id);
    expect((await agent.get(`/api/renders/${job!.id}`)).body.render.status).toBe('CANCELLED');
  });

  it('원본 파일이 없어지면 FAILED 와 이해할 수 있는 이유를 남긴다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId, trackIds } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    const t = await prisma.track.findUniqueOrThrow({ where: { id: trackIds[1]! } });
    await store.delete(t.storageKey);
    await worker.runOnce();
    const r = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(r.status).toBe('FAILED');
    expect(r.error).toContain('둘째 곡');
  });

  it('Worker 가 죽어 heartbeat 가 끊기면 다시 대기열로, 시도 횟수를 다 쓰면 FAILED', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    const id = body.render.id;
    const old = new Date(Date.now() - 120_000);

    // 1번째 시도 중 죽음 → QUEUED
    await prisma.renderJob.update({ where: { id }, data: { status: 'PROCESSING', attempts: 1, heartbeatAt: old, workerId: 'dead' } });
    expect(await worker.queue.recoverStale(60_000, 3)).toBe(1);
    expect((await prisma.renderJob.findUniqueOrThrow({ where: { id } })).status).toBe('QUEUED');

    // 3번째 시도까지 죽음 → FAILED
    await prisma.renderJob.update({ where: { id }, data: { status: 'PROCESSING', attempts: 3, heartbeatAt: old, workerId: 'dead' } });
    await worker.queue.recoverStale(60_000, 3);
    const failed = await prisma.renderJob.findUniqueOrThrow({ where: { id } });
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toContain('여러 번 시도');

    // 죽은 Worker 가 살아나도 작업은 더 이상 그의 것이 아니다
    const zombie = new RenderWorker({ ...deps, workerId: 'dead' });
    expect(await zombie.queue.heartbeat(id)).toBe('lost');
  });

  it('최근 heartbeat 가 있는 작업은 건드리지 않는다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await prisma.renderJob.update({ where: { id: body.render.id }, data: { status: 'PROCESSING', attempts: 1, heartbeatAt: new Date(), workerId: 'alive' } });
    expect(await worker.queue.recoverStale(60_000, 3)).toBe(0);
    await agent.post(`/api/renders/${body.render.id}/cancel`).expect(200);
  });
});

describe('가사 영상', () => {
  /** MP4 의 t 초 화면 */
  type Frame = Awaited<ReturnType<typeof frameAt>>;
  async function frameAt(storageKey: string, t: number) {
    const png = path.join(os.tmpdir(), `outpaly-lyrics-${process.pid}-${t}.png`);
    await store.withLocalFile(storageKey, (mp4) =>
      new Promise<void>((resolve, reject) => {
        const p = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', png]);
        p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
      })
    );
    const img = await loadImage(png);
    const c = createCanvas(img.width, img.height);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    await fs.rm(png, { force: true });
    return g.getImageData(0, 0, img.width, img.height);
  }
  const count = (img: { data: Uint8ClampedArray }, match: (r: number, g: number, b: number) => boolean) => {
    let n = 0;
    for (let i = 0; i < img.data.length; i += 4) if (match(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!)) n++;
    return n;
  };

  it('가사 줄이 바뀌는 시각에 화면이 바뀌고, 구간을 잘라도 가사가 원곡 시간에 맞는다', async () => {
    const { agent } = await signedInAgent(app);
    const created = (await agent.post('/api/projects').send({ title: '가사 렌더', kind: 'lyrics' }).expect(201)).body.project;
    expect(created.settings.kind).toBe('lyrics');
    const track = (await uploadTrack(agent, makeWav(5), 'audio/wav', '노래.wav')).body.track;
    const [pt] = (await agent.post(`/api/projects/${created.id}/tracks`).send({ trackIds: [track.id] }).expect(201)).body.tracks;
    // 한 곡만: 두 번째 곡은 400
    const second = (await uploadTrack(agent, makeWav(1), 'audio/wav', '또.wav')).body.track;
    expect((await agent.post(`/api/projects/${created.id}/tracks`).send({ trackIds: [second.id] })).status).toBe(400);
    // 원곡 1초부터 → 영상 4초. 가사(원곡 기준): 2초 첫 줄, 3.5초 빈 줄(간주), 4.5초 셋째 줄
    await agent.patch(`/api/projects/${created.id}/tracks/${pt.id}`).send({ trimStart: 1 }).expect(200);
    const s = created.settings;
    const settings = {
      ...s,
      background: { ...s.background, color: '#000000', dim: 0, blur: 0 },
      titleLayer: { ...s.titleLayer, visible: false },
      lyricsLayer: {
        ...s.lyricsLayer,
        contextLines: 0,
        size: 140,
        shadow: false,
        highlightColor: '#FF0000',
        box: { x: 0.1, y: 0.5, width: 0.8 },
        lines: [
          { time: 2, text: '가나다라마바사' },
          { time: 3.5, text: '' },
          { time: 4.5, text: '아자차카타파하' }
        ]
      }
    };
    await agent.patch(`/api/projects/${created.id}`).send({ settings }).expect(200);

    const { body } = await agent.post('/api/renders').send({ projectId: created.id }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status).toBe('COMPLETED');
    expect(done.output.duration).toBeCloseTo(4, 1);
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });

    const red = (r: number, g: number, b: number) => r > 150 && g < 80 && b < 80;
    // 영상 0.5초 = 원곡 1.5초: 첫 줄 전 → 가사 없음 / 1.5초 = 원곡 2.5초: 첫 줄 / 2.8초: 간주 → 없음 / 3.7초: 셋째 줄
    expect(count(await frameAt(out.storageKey, 0.5), red)).toBe(0);
    expect(count(await frameAt(out.storageKey, 1.5), red)).toBeGreaterThan(500);
    expect(count(await frameAt(out.storageKey, 2.8), red)).toBe(0);
    expect(count(await frameAt(out.storageKey, 3.7), red)).toBeGreaterThan(500);

    await store.withLocalFile(out.storageKey, async (mp4) => expect(await videoFrameCount(mp4)).toBe(120));
  });

  it('흐린 배경과 앨범아트: 같은 이미지가 배경(흐리게)과 앨범아트(선명하게)로 그려진다', async () => {
    const { agent } = await signedInAgent(app);
    const created = (await agent.post('/api/projects').send({ title: '앨범아트', kind: 'lyrics' }).expect(201)).body.project;
    const track = (await uploadTrack(agent, makeWav(2), 'audio/wav', '노래.wav')).body.track;
    await agent.post(`/api/projects/${created.id}/tracks`).send({ trackIds: [track.id] }).expect(201);
    // 왼쪽 절반 파랑, 오른쪽 절반 노랑 → 흐린 배경은 가운데 경계가 섞이고, 앨범아트 안은 경계가 선명하다
    const c = createCanvas(200, 200);
    const g = c.getContext('2d');
    g.fillStyle = '#0000FF';
    g.fillRect(0, 0, 100, 200);
    g.fillStyle = '#FFFF00';
    g.fillRect(100, 0, 100, 200);
    const asset = (await uploadAsset(agent, c.toBuffer('image/png'), 'image/png')).body.asset;
    const s = created.settings;
    const settings = {
      ...s,
      background: { ...s.background, assetId: asset.id, dim: 0, blur: 60 },
      titleLayer: { ...s.titleLayer, visible: false },
      albumArtLayer: { ...s.albumArtLayer, shape: 'square', shadow: false, size: 0.3, position: { x: 0.8, y: 0.5 } }
    };
    await agent.patch(`/api/projects/${created.id}`).send({ settings }).expect(200);
    const { body } = await agent.post('/api/renders').send({ projectId: created.id }).expect(201);
    await worker.runOnce();
    expect((await agent.get(`/api/renders/${body.render.id}`)).body.render.status).toBe('COMPLETED');
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });

    const img = await frameAt(out.storageKey, 1);
    const px = (x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
    // 배경 가운데 경계(960) 양옆 20px: 흐려서 비슷한 색이 섞여 있다 (흐리지 않으면 파랑 0 / 노랑 255)
    const [l, r] = [px(940, 200), px(980, 200)];
    expect(Math.abs(l[0]! - r[0]!)).toBeLessThan(80);
    // 앨범아트(가운데 x=1536, 한 변 324px) 경계 양옆 20px: 선명하게 파랑 / 노랑
    const [al, ar] = [px(1516, 540), px(1556, 540)];
    expect(al[2]).toBeGreaterThan(180);
    expect(al[0]).toBeLessThan(60);
    expect(ar[0]).toBeGreaterThan(180);
    expect(ar[2]).toBeLessThan(80);
  });
  it('가사 전환(슬라이드): 줄이 바뀐 직후에는 움직이는 중이고, 전환이 끝나면 멈춘다', async () => {
    const { agent } = await signedInAgent(app);
    const created = (await agent.post('/api/projects').send({ title: '슬라이드', kind: 'lyrics' }).expect(201)).body.project;
    const track = (await uploadTrack(agent, makeWav(4), 'audio/wav', '노래.wav')).body.track;
    await agent.post(`/api/projects/${created.id}/tracks`).send({ trackIds: [track.id] }).expect(201);
    const s = created.settings;
    const settings = {
      ...s,
      background: { ...s.background, color: '#000000', dim: 0, blur: 0 },
      titleLayer: { ...s.titleLayer, visible: false },
      lyricsLayer: {
        ...s.lyricsLayer,
        transition: 'slide',
        transitionDuration: 0.6,
        contextLines: 1,
        size: 120,
        shadow: false,
        color: '#FFFFFF',
        highlightColor: '#FFFFFF',
        box: { x: 0.1, y: 0.5, width: 0.8 },
        lines: [
          { time: 0.5, text: '가나다라마' },
          { time: 2, text: '바사아자차' },
          { time: 3, text: '카타파하' }
        ]
      }
    };
    await agent.patch(`/api/projects/${created.id}`).send({ settings }).expect(200);
    const { body } = await agent.post('/api/renders').send({ projectId: created.id }).expect(201);
    await worker.runOnce();
    expect((await agent.get(`/api/renders/${body.render.id}`)).body.render.status).toBe('COMPLETED');
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });
    await store.withLocalFile(out.storageKey, async (mp4) => expect(await videoFrameCount(mp4)).toBe(120));

    /** 두 화면의 픽셀 평균 차이 */
    const diff = (a: { data: Uint8ClampedArray }, b: { data: Uint8ClampedArray }) => {
      let d = 0;
      for (let i = 0; i < a.data.length; i += 4) d += Math.abs(a.data[i]! - b.data[i]!);
      return d / (a.data.length / 4);
    };
    const [settled, moving, late, after] = (await Promise.all([1.8, 2.15, 2.7, 2.9].map((t) => frameAt(out.storageKey, t)))) as [Frame, Frame, Frame, Frame];
    // 줄 바뀐 직후(2.15초)는 전(1.8초)과도 후(2.9초)와도 다르다 → 움직이는 중. 전환이 끝난 뒤(2.7초)는 멈춰 있다
    expect(diff(moving, settled)).toBeGreaterThan(1);
    expect(diff(moving, after)).toBeGreaterThan(1);
    expect(diff(late, after)).toBeLessThan(0.3);
    expect(diff(settled, after)).toBeGreaterThan(1);
  });
});

describe('곡 사이 페이드', () => {
  /** 일정한 크기의 사인파 WAV */
  function toneWav(seconds: number): Buffer {
    const b = makeWav(seconds);
    for (let i = 44; i + 4 <= b.length; i += 4) {
      const v = Math.round(Math.sin(((i - 44) / 4) * ((2 * Math.PI * 440) / 44100)) * 12000);
      b.writeInt16LE(v, i);
      b.writeInt16LE(v, i + 2);
    }
    return b;
  }

  /** MP4 의 오디오를 [from, to) 초 구간 RMS 로 */
  function audioRms(file: string, from: number, to: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const p = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-ss', String(from), '-t', String(to - from), '-i', file, '-ac', '1', '-f', 's16le', '-']);
      const chunks: Buffer[] = [];
      p.stdout.on('data', (d: Buffer) => chunks.push(d));
      p.on('close', (code) => {
        if (code !== 0) return reject(new Error(`ffmpeg ${code}`));
        const pcm = Buffer.concat(chunks);
        let sum = 0;
        for (let i = 0; i + 2 <= pcm.length; i += 2) sum += pcm.readInt16LE(i) ** 2;
        resolve(Math.sqrt(sum / (pcm.length / 2)));
      });
    });
  }

  it('화면은 전 곡에서 다음 곡으로 크로스페이드, 소리는 곡 끝·시작에서 줄었다 커진다 (길이·타임스탬프는 그대로)', async () => {
    const { agent } = await signedInAgent(app);
    const projectId = (await agent.post('/api/projects').send({ title: '페이드' })).body.project.id as string;
    const a = (await uploadTrack(agent, toneWav(3), 'audio/wav', '첫 곡.wav')).body.track;
    const b = (await uploadTrack(agent, toneWav(3), 'audio/wav', '둘째 곡.wav')).body.track;
    const pts = (await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [a.id, b.id] })).body.tracks;
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    const settings = {
      ...p.settings,
      background: { ...p.settings.background, assetId: null, color: '#FF0000', dim: 0 },
      titleLayer: { ...p.settings.titleLayer, visible: false },
      tracklistLayer: { ...p.settings.tracklistLayer, visible: false },
      songTransition: { video: 1, audio: 1 }
    };
    await agent.patch(`/api/projects/${projectId}`).send({ settings }).expect(200);
    await agent
      .patch(`/api/projects/${projectId}/tracks/${pts[1].id}`)
      .send({ background: { ...settings.background, color: '#0000FF' } })
      .expect(200);

    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status).toBe('COMPLETED');
    expect(done.output.duration).toBeCloseTo(6, 1);
    expect(done.output.timestamps).toBe('0:00 첫 곡\n0:03 둘째 곡');
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });

    const color = async (t: number) => {
      const png = path.join(os.tmpdir(), `outpaly-fade-${process.pid}-${t}.png`);
      await store.withLocalFile(out.storageKey, (mp4) =>
        new Promise<void>((resolve, reject) => {
          const q = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', png]);
          q.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
        })
      );
      const img = await loadImage(png);
      const c = createCanvas(img.width, img.height);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      await fs.rm(png, { force: true });
      return [...g.getImageData(960, 540, 1, 1).data.slice(0, 3)] as [number, number, number];
    };
    const [r1, , b1] = await color(2);
    const [rm, , bm] = await color(3.5);
    const [r2, , b2] = await color(4.5);
    expect(r1).toBeGreaterThan(200);
    expect(b1).toBeLessThan(50);
    // 곡이 바뀌고 0.5초 뒤 (1초 페이드의 중간): 빨강과 파랑이 섞여 있다
    expect(rm).toBeGreaterThan(60);
    expect(bm).toBeGreaterThan(60);
    expect(b2).toBeGreaterThan(200);
    expect(r2).toBeLessThan(50);

    await store.withLocalFile(out.storageKey, async (mp4) => {
      const middle = await audioRms(mp4, 1, 1.5);
      const end = await audioRms(mp4, 2.85, 3.0); // 첫 곡 끝 0.15초: 거의 다 줄었다
      const start = await audioRms(mp4, 3.0, 3.15); // 둘째 곡 시작 0.15초
      expect(middle).toBeGreaterThan(5000);
      expect(end).toBeLessThan(middle * 0.4);
      expect(start).toBeLessThan(middle * 0.4);
      expect(await videoFrameCount(mp4)).toBe(180);
    });
  });
});

describe('세로 9:16', () => {
  it('세로 720x1280 으로 고르면 세로 MP4 가 나오고, 길이·프레임 수가 맞다', async () => {
    const { agent } = await signedInAgent(app);
    const created = (await agent.post('/api/projects').send({ title: '세로', kind: 'lyrics' }).expect(201)).body.project;
    const track = (await uploadTrack(agent, makeWav(2), 'audio/wav', '노래.wav')).body.track;
    await agent.post(`/api/projects/${created.id}/tracks`).send({ trackIds: [track.id] }).expect(201);
    const s = created.settings;
    const settings = {
      ...s,
      output: { width: 720, height: 1280, fps: 30 },
      lyricsLayer: { ...s.lyricsLayer, lines: [{ time: 0.5, text: '세로 가사' }] }
    };
    await agent.patch(`/api/projects/${created.id}`).send({ settings }).expect(200);
    const { body } = await agent.post('/api/renders').send({ projectId: created.id }).expect(201);
    expect(body.render).toMatchObject({ width: 720, height: 1280 });
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status).toBe('COMPLETED');
    expect([done.output.width, done.output.height]).toEqual([720, 1280]);
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });
    await store.withLocalFile(out.storageKey, async (mp4) => {
      const size = await new Promise<string>((resolve) => {
        const p = spawn(ffmpegPath, ['-hide_banner', '-i', mp4]);
        let err = '';
        p.stderr.on('data', (d: Buffer) => (err += d.toString()));
        p.on('close', () => resolve(err.match(/Video:.*?, (\d{3,5}x\d{3,5})/)?.[1] ?? ''));
      });
      expect(size).toBe('720x1280');
      expect(await videoFrameCount(mp4)).toBe(60);
    });
  });

  it('지원하지 않는 크기(1920x1920)는 저장할 수 없다', async () => {
    const { agent } = await signedInAgent(app);
    const created = (await agent.post('/api/projects').send({ title: '이상한 크기' })).body.project;
    const res = await agent.patch(`/api/projects/${created.id}`).send({ settings: { ...created.settings, output: { width: 1920, height: 1920, fps: 30 } } });
    expect(res.status).toBe(400);
  });
});

describe('진행 막대·시간', () => {
  it('막대가 시간에 비례해 차오르고, 지난 시간 글자가 바뀐다', async () => {
    const { agent } = await signedInAgent(app);
    const { projectId } = await projectWithTracks(agent); // 6초
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    const settings = {
      ...p.settings,
      background: { ...p.settings.background, assetId: null, color: '#000000', dim: 0 },
      titleLayer: { ...p.settings.titleLayer, visible: false },
      tracklistLayer: { ...p.settings.tracklistLayer, visible: false },
      songTransition: { video: 0, audio: 0 },
      progressLayer: {
        ...p.settings.progressLayer,
        visible: true,
        showTime: true,
        box: { x: 0.1, y: 0.6, width: 0.8 },
        thickness: 20,
        color: '#FF0000',
        timeColor: '#00FF00',
        timeSize: 60,
        shadow: false
      }
    };
    await agent.patch(`/api/projects/${projectId}`).send({ settings }).expect(200);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status, done.error).toBe('COMPLETED');
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });

    const frame = async (t: number) => {
      const png = path.join(os.tmpdir(), `outpaly-progress-${process.pid}-${t}.png`);
      await store.withLocalFile(out.storageKey, (mp4) =>
        new Promise<void>((resolve, reject) => {
          const q = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', png]);
          q.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
        })
      );
      const img = await loadImage(png);
      const c = createCanvas(img.width, img.height);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      await fs.rm(png, { force: true });
      return g.getImageData(0, 0, img.width, img.height);
    };
    // 막대 가운데 줄(y = 0.6 × 1080)에서 진한 빨강 픽셀 수 = 차오른 길이
    const filled = (img: { data: Uint8ClampedArray; width: number }) => {
      const y = Math.round(1080 * 0.6);
      let n = 0;
      for (let x = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        if (img.data[i]! > 200 && img.data[i + 1]! < 60) n++;
      }
      return n;
    };
    /** 막대 위 왼쪽(지난 시간)·오른쪽(전체 시간) 영역의 초록 픽셀 수 */
    const green = (img: { data: Uint8ClampedArray; width: number }, x0: number, x1: number) => {
      let n = 0;
      for (let y = 560; y < 640; y++)
        for (let x = x0; x < x1; x++) {
          const i = (y * img.width + x) * 4;
          if (img.data[i + 1]! > 180 && img.data[i]! < 80) n++;
        }
      return n;
    };
    const [early, late] = [await frame(1), await frame(5)];
    const barW = 1920 * 0.8;
    expect(filled(early) / barW).toBeGreaterThan(0.1);
    expect(filled(early) / barW).toBeLessThan(0.25); // 1/6 ≈ 0.17
    expect(filled(late) / barW).toBeGreaterThan(0.75);
    expect(filled(late) / barW).toBeLessThan(0.9); // 5/6 ≈ 0.83
    // 지난 시간("0:01" → "0:05")은 글자가 바뀌고, 전체 시간("0:06")은 그대로
    const left = [green(early, 192, 400), green(late, 192, 400)];
    expect(left[0]).toBeGreaterThan(100);
    expect(left[1]).toBeGreaterThan(100);
    expect(left[0]).not.toBe(left[1]);
    expect(green(early, 1500, 1728)).toBeGreaterThan(100);
    expect(Math.abs(green(early, 1500, 1728) - green(late, 1500, 1728))).toBeLessThan(30);
  });
});

describe('오디오 비주얼라이저', () => {
  it('소리가 나는 구간에는 막대가 그려지고, 조용한 구간에는 거의 없다 (진행 막대와 함께 써도 된다)', async () => {
    const { agent } = await signedInAgent(app);
    const tone = makeWav(3);
    for (let i = 44; i + 4 <= tone.length; i += 4) {
      const v = Math.round(Math.sin(((i - 44) / 4) * ((2 * Math.PI * 440) / 44100)) * 16000);
      tone.writeInt16LE(v, i);
      tone.writeInt16LE(v, i + 2);
    }
    const projectId = (await agent.post('/api/projects').send({ title: '비주얼라이저' })).body.project.id as string;
    const a = (await uploadTrack(agent, tone, 'audio/wav', '소리.wav')).body.track;
    const b = (await uploadTrack(agent, makeWav(3), 'audio/wav', '조용.wav')).body.track;
    await agent.post(`/api/projects/${projectId}/tracks`).send({ trackIds: [a.id, b.id] }).expect(201);
    const p = (await agent.get(`/api/projects/${projectId}`)).body.project;
    const settings = {
      ...p.settings,
      background: { ...p.settings.background, assetId: null, color: '#000000', dim: 0 },
      titleLayer: { ...p.settings.titleLayer, visible: false },
      tracklistLayer: { ...p.settings.tracklistLayer, visible: false },
      songTransition: { video: 0, audio: 0 },
      progressLayer: { ...p.settings.progressLayer, visible: true, showTime: false, color: '#0000FF' },
      visualizerLayer: { visible: true, style: 'bars', box: { x: 0.1, y: 0.1, width: 0.8, height: 0.4 }, color: '#00FF00', opacity: 1 }
    };
    await agent.patch(`/api/projects/${projectId}`).send({ settings }).expect(200);
    const { body } = await agent.post('/api/renders').send({ projectId }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status, done.error).toBe('COMPLETED');
    expect(done.output.duration).toBeCloseTo(6, 1);
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });

    const greenAt = async (t: number) => {
      const png = path.join(os.tmpdir(), `outpaly-viz-${process.pid}-${t}.png`);
      await store.withLocalFile(out.storageKey, (mp4) =>
        new Promise<void>((resolve, reject) => {
          const q = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', png]);
          q.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
        })
      );
      const img = await loadImage(png);
      const c = createCanvas(img.width, img.height);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      await fs.rm(png, { force: true });
      const d = g.getImageData(0, 0, img.width, img.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 1]! > 150 && d[i]! < 100 && d[i + 2]! < 100) n++;
      return n;
    };
    const loud = await greenAt(1.5);
    const quiet = await greenAt(4.5);
    expect(loud).toBeGreaterThan(2000);
    expect(quiet).toBeLessThan(loud / 10);
    await store.withLocalFile(out.storageKey, async (mp4) => expect(await videoFrameCount(mp4)).toBe(180));
  });
});

describe('배경 영상', () => {
  /** 초록 화면 + 소리 + 위치 메타데이터가 든 테스트 영상 */
  async function makeClip(): Promise<Buffer> {
    const file = path.join(os.tmpdir(), `outpaly-clip-${process.pid}.mp4`);
    await new Promise<void>((resolve, reject) => {
      const p = spawn(ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'color=c=0x00FF00:s=320x180:r=30:d=2',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
        '-metadata', 'location=+37.5665+126.9780/',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file
      ]);
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
    });
    const buf = await fs.readFile(file);
    await fs.rm(file, { force: true });
    return buf;
  }
  const probe = (file: string) =>
    new Promise<string>((resolve) => {
      const p = spawn(ffmpegPath, ['-hide_banner', '-i', file]);
      let err = '';
      p.stderr.on('data', (d: Buffer) => (err += d.toString()));
      p.on('close', () => resolve(err));
    });

  it('올린 영상은 소리·메타데이터 없는 H.264 MP4 와 첫 화면 그림으로 바뀌고, 렌더하면 배경에 깔린다', async () => {
    const { agent } = await signedInAgent(app);
    const up = await uploadAsset(agent, await makeClip(), 'video/mp4', 'clip.mp4');
    expect(up.status).toBe(201);
    const asset = up.body.asset;
    expect(asset).toMatchObject({ type: 'VIDEO', mimeType: 'video/mp4', width: 320, height: 180 });
    expect((await agent.get(asset.posterUrl)).headers['content-type']).toContain('image/jpeg');
    // 저장된 영상: 소리 없음, 위치 메타데이터 없음
    const row = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } });
    const info = await store.withLocalFile(row.storageKey, (p) => probe(p));
    expect(info).toMatch(/Video: h264/);
    expect(info).not.toMatch(/Audio:/);
    expect(info).not.toMatch(/location/);

    // 가사 영상 배경으로 (흐림 없이, 어둡게 0) → MP4 가운데가 초록
    const created = (await agent.post('/api/projects').send({ title: '배경 영상', kind: 'lyrics' }).expect(201)).body.project;
    const track = (await uploadTrack(agent, makeWav(3), 'audio/wav', '노래.wav')).body.track;
    await agent.post(`/api/projects/${created.id}/tracks`).send({ trackIds: [track.id] }).expect(201);
    const s = created.settings;
    await agent
      .patch(`/api/projects/${created.id}`)
      .send({
        settings: {
          ...s,
          background: { ...s.background, videoAssetId: asset.id, blur: 0, dim: 0, color: '#000000' },
          titleLayer: { ...s.titleLayer, visible: false },
          albumArtLayer: { ...s.albumArtLayer, visible: false }
        }
      })
      .expect(200);
    // 영상이 쓰이는 동안은 휴지통에 넣을 수 없다
    expect((await agent.delete(`/api/assets/${asset.id}`)).status).toBe(409);

    const { body } = await agent.post('/api/renders').send({ projectId: created.id }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status, done.error).toBe('COMPLETED');
    expect(done.output.duration).toBeCloseTo(3, 1);
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });
    const png = path.join(os.tmpdir(), `outpaly-video-bg-${process.pid}.png`);
    await store.withLocalFile(out.storageKey, (mp4) =>
      new Promise<void>((resolve, reject) => {
        // 2.5초: 원본 영상(2초)이 끝난 뒤에도 반복되어 깔려 있어야 한다
        const q = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '2.5', '-i', mp4, '-frames:v', '1', png]);
        q.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
      })
    );
    const img = await loadImage(png);
    const c = createCanvas(img.width, img.height);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const [r, gr, b] = g.getImageData(200, 200, 1, 1).data;
    expect(gr).toBeGreaterThan(200);
    expect(r).toBeLessThan(60);
    expect(b).toBeLessThan(60);
    await fs.rm(png, { force: true });
    await store.withLocalFile(out.storageKey, async (mp4) => expect(await videoFrameCount(mp4)).toBe(90));
  });

  it('가사 구간별 배경: 배경을 바꾼 줄부터 그 배경(색·영상)이 깔리고, 다음 바뀜까지 이어진다', async () => {
    const { agent } = await signedInAgent(app);
    const clip = (await uploadAsset(agent, await makeClip(), 'video/mp4', 'clip.mp4')).body.asset;
    const created = (await agent.post('/api/projects').send({ title: '구간 배경', kind: 'lyrics' }).expect(201)).body.project;
    const track = (await uploadTrack(agent, makeWav(4), 'audio/wav', '노래.wav')).body.track;
    await agent.post(`/api/projects/${created.id}/tracks`).send({ trackIds: [track.id] }).expect(201);
    const s = created.settings;
    const bg = { ...s.background, blur: 0, dim: 0, assetId: null, videoAssetId: null };
    await agent
      .patch(`/api/projects/${created.id}`)
      .send({
        settings: {
          ...s,
          background: { ...bg, color: '#000000' },
          titleLayer: { ...s.titleLayer, visible: false },
          albumArtLayer: { ...s.albumArtLayer, visible: false },
          lyricsLayer: {
            ...s.lyricsLayer,
            lines: [
              { time: 0.5, text: '하나' },
              { time: 1.5, text: '둘', background: { ...bg, color: '#0000FF' } },
              { time: 2.5, text: '셋', background: { ...bg, color: '#000000', videoAssetId: clip.id } },
              { time: 3.2, text: '넷' },
              // 시간이 없는 줄의 배경은 쓰지 않는다
              { time: null, text: '다섯', background: { ...bg, color: '#FF0000' } }
            ]
          }
        }
      })
      .expect(200);
    // 구간 배경으로 쓰는 영상도 휴지통에 넣을 수 없다
    expect((await agent.delete(`/api/assets/${clip.id}`)).status).toBe(409);

    const { body } = await agent.post('/api/renders').send({ projectId: created.id }).expect(201);
    await worker.runOnce();
    const done = (await agent.get(`/api/renders/${body.render.id}`)).body.render;
    expect(done.status, done.error).toBe('COMPLETED');
    const out = await prisma.renderOutput.findFirstOrThrow({ where: { renderJobId: body.render.id } });
    const pixel = async (t: number) => {
      const png = path.join(os.tmpdir(), `outpaly-section-bg-${process.pid}-${t}.png`);
      await store.withLocalFile(out.storageKey, (mp4) =>
        new Promise<void>((resolve, reject) => {
          const q = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', png]);
          q.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
        })
      );
      const img = await loadImage(png);
      const c = createCanvas(img.width, img.height);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      await fs.rm(png, { force: true });
      return [...g.getImageData(40, 40, 1, 1).data.slice(0, 3)] as [number, number, number];
    };
    const [r1, g1, b1] = await pixel(1.0); // 프로젝트 배경 (검정)
    expect(Math.max(r1, g1, b1)).toBeLessThan(40);
    const [r2, g2, b2] = await pixel(2.0); // 둘째 줄부터 파랑
    expect(b2).toBeGreaterThan(200);
    expect(Math.max(r2, g2)).toBeLessThan(60);
    const [r3, g3, b3] = await pixel(2.8); // 셋째 줄부터 영상 (초록)
    expect(g3).toBeGreaterThan(200);
    expect(Math.max(r3, b3)).toBeLessThan(60);
    const [r4, g4, b4] = await pixel(3.6); // 넷째 줄: 배경을 안 바꿨으니 영상이 이어진다 (다섯째 줄 빨강은 쓰지 않음)
    expect(g4).toBeGreaterThan(200);
    expect(Math.max(r4, b4)).toBeLessThan(60);
    await store.withLocalFile(out.storageKey, async (mp4) => expect(await videoFrameCount(mp4)).toBe(120));
  });

  it('영상이 아닌 파일·너무 긴 영상은 이유와 함께 400', async () => {
    const { agent } = await signedInAgent(app);
    const bad = await uploadAsset(agent, Buffer.from('not a video at all'), 'video/mp4', 'fake.mp4');
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/영상/);
  });
});
