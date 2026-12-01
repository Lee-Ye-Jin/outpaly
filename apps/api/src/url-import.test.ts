// 링크로 음악 가져오기: 내부 주소 차단(SSRF), 공유 링크 변환, 실제 가져오기·거절

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { prisma } from './lib/prisma.ts';
import { directDownloadUrl, isPublicAddress } from './modules/tracks/url-import.ts';
import { makeWav, signedInAgent } from '../test/helpers.ts';

const app = createApp();
let server: http.Server;
let base = '';

beforeAll(async () => {
  // 테스트용 파일 서버 (127.0.0.1). 가져오기는 원래 내부 주소를 막으므로 일부 테스트에서만 허용한다
  server = http.createServer((req, res) => {
    if (req.url === '/song.wav') {
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('01_내 노래.wav')}` });
      res.end(makeWav(2));
    } else if (req.url === '/redirect') {
      res.writeHead(302, { location: '/song.wav' });
      res.end();
    } else if (req.url === '/page') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>hello</html>');
    } else if (req.url === '/huge') {
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': String(500 * 1024 * 1024) });
      res.end();
    } else if (req.url === '/text.mp3') {
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      res.end('this is not audio at all');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await prisma.$disconnect();
});
afterEach(() => {
  delete process.env.URL_IMPORT_ALLOW_PRIVATE;
});

describe('내부 주소 차단', () => {
  it('사설·루프백·링크로컬·메타데이터 주소는 공인 주소가 아니다', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.0.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('내부 주소 링크는 400 (허용 설정이 없으면)', async () => {
    const { agent } = await signedInAgent(app);
    const res = await agent.post('/api/tracks/import-url').send({ url: `${base}/song.wav` });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/내부 네트워크|기본 포트/);
    for (const url of ['http://169.254.169.254/latest/meta-data', 'http://localhost/song.wav', 'file:///etc/passwd', 'http://user:pw@example.com/a.mp3']) {
      expect((await agent.post('/api/tracks/import-url').send({ url })).status, url).toBe(400);
    }
  });
});

describe('공유 링크', () => {
  it('구글 드라이브·드롭박스 공유 링크는 바로 받는 주소로, 음원 서비스는 거절', () => {
    expect(directDownloadUrl('https://drive.google.com/file/d/abc_123-X/view?usp=sharing').href).toBe('https://drive.google.com/uc?export=download&id=abc_123-X');
    expect(directDownloadUrl('https://www.dropbox.com/scl/fi/xyz/song.mp3?rlkey=k&dl=0').searchParams.get('dl')).toBe('1');
    expect(() => directDownloadUrl('https://www.youtube.com/watch?v=abc')).toThrow(/서비스/);
    expect(() => directDownloadUrl('https://youtu.be/abc')).toThrow(/서비스/);
    expect(() => directDownloadUrl('아무 글자')).toThrow(/형식/);
  });
});

describe('가져오기', () => {
  it('파일 링크(리다이렉트 포함)에서 받아 업로드와 같은 검사를 거쳐 내 음악에 등록한다', async () => {
    process.env.URL_IMPORT_ALLOW_PRIVATE = '1';
    const { agent } = await signedInAgent(app);
    const res = await agent.post('/api/tracks/import-url').send({ url: `${base}/redirect` });
    expect(res.status).toBe(201);
    expect(res.body.track).toMatchObject({ title: '내 노래', mimeType: 'audio/wav' });
    expect(res.body.track.duration).toBeCloseTo(2, 1);
    const list = (await agent.get('/api/tracks')).body.tracks;
    expect(list.map((t: { id: string }) => t.id)).toContain(res.body.track.id);
    // 재생도 된다 (저장소에 실제로 들어갔다)
    expect((await agent.get(`/api/tracks/${res.body.track.id}/stream`)).status).toBe(200);
  });

  it('웹 페이지·너무 큰 파일·오디오가 아닌 파일·없는 파일은 이유와 함께 400', async () => {
    process.env.URL_IMPORT_ALLOW_PRIVATE = '1';
    const { agent } = await signedInAgent(app);
    const msg = async (p: string) => {
      const r = await agent.post('/api/tracks/import-url').send({ url: `${base}${p}` });
      expect(r.status, p).toBe(400);
      return r.body.error.message as string;
    };
    expect(await msg('/page')).toMatch(/웹 페이지/);
    expect(await msg('/huge')).toMatch(/너무 커요/);
    expect(await msg('/text.mp3')).toMatch(/MP3 또는 WAV|읽을 수 없어요/);
    expect(await msg('/missing.mp3')).toMatch(/404/);
    expect((await agent.get('/api/tracks')).body.tracks).toEqual([]);
  });
});
