// 배포 확인용 스모크 테스트: 가입 → 업로드 동의 → 음원 업로드 → 프로젝트 → MP4 렌더 → 다운로드 → 탈퇴.
// 실행: CHECK_BASE_URL=https://내주소 npx tsx tools/mobile-check/smoke.ts   (기본 http://localhost:5173)
import { randomBytes } from 'node:crypto';
import { request, type APIResponse } from '@playwright/test';

const BASE = process.env.CHECK_BASE_URL ?? 'http://localhost:5173';
const step = (msg: string) => console.log(`✓ ${msg}`);

function makeWav(seconds: number): Buffer {
  const rate = 22050;
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 8000), 44 + i * 2);
  return b;
}

async function main() {
  const email = `smoke-${Date.now()}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const ok = async (r: APIResponse, what: string) => {
    if (!r.ok()) throw new Error(`${what} 실패: ${r.status()} ${(await r.text()).slice(0, 200)}`);
    return r.status() === 204 ? null : r.json();
  };
  let registered = false;
  try {
    const health = await ok(await api.get('/api/health'), 'health');
    step(`API 연결 (DB ${health.db.ok ? '정상' : '오류'})`);
    await ok(await api.post('/api/auth/register', { data: { email, password, agreeTerms: true, agreePrivacy: true, agreeAge: true } }), '가입');
    registered = true;
    const me = await ok(await api.get('/api/auth/me'), '세션');
    step(`가입·로그인 유지 (${me.user.email})`);
    await ok(await api.post('/api/auth/upload-consent', { data: { version: 1 } }), '업로드 동의');
    const body = makeWav(4);
    const t = await ok(await api.post('/api/tracks/upload-url', { data: { filename: 'smoke.wav', mimeType: 'audio/wav', sizeBytes: body.length } }), '업로드 주소');
    await ok(await api.put(t.url, { data: body, headers: t.headers }), '업로드');
    const track = (await ok(await api.post('/api/tracks/complete', { data: { key: t.key, filename: 'smoke.wav' } }), '업로드 완료')).track;
    step(`음원 업로드 (${track.duration.toFixed(1)}초)`);
    const project = (await ok(await api.post('/api/projects', { data: { title: '[확인용] 스모크', kind: 'lyrics' } }), '프로젝트')).project;
    await ok(await api.post(`/api/projects/${project.id}/tracks`, { data: { trackIds: [track.id] } }), '곡 추가');
    const render = (await ok(await api.post('/api/renders', { data: { projectId: project.id } }), '렌더 요청')).render;
    step('렌더 요청');
    const started = Date.now();
    let job = render;
    while (!['COMPLETED', 'FAILED', 'CANCELLED'].includes(job.status)) {
      if (Date.now() - started > 180_000) throw new Error('렌더가 3분 안에 끝나지 않음 (Worker 가 떠 있는지 확인)');
      await new Promise((r) => setTimeout(r, 1500));
      job = (await ok(await api.get(`/api/renders/${render.id}`), '렌더 상태')).render;
    }
    if (job.status !== 'COMPLETED') throw new Error(`렌더 ${job.status}: ${job.error}`);
    step(`MP4 완성 (${((Date.now() - started) / 1000).toFixed(1)}초, ${job.output.width}x${job.output.height}, ${(job.output.sizeBytes / 1024).toFixed(0)}KB)`);
    const mp4 = await api.get(job.output.downloadUrl);
    const bytes = await mp4.body();
    if (!mp4.ok() || bytes.subarray(4, 8).toString() !== 'ftyp') throw new Error('MP4 다운로드가 올바르지 않음');
    step('MP4 다운로드');
  } finally {
    if (registered) {
      const r = await api.delete('/api/auth/me', { data: { password, confirm: '탈퇴' } });
      console.log(r.status() === 204 ? '✓ 테스트 계정 탈퇴 (데이터·파일 삭제)' : `! 탈퇴 실패 ${r.status()}`);
    }
    await api.dispose();
  }
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exitCode = 1;
});
