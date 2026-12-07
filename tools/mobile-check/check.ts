// 모바일 화면 검사: iPhone 13 (WebKit) · Pixel 7 (Chromium) 에뮬레이션으로 주요 화면을 돌며
// 가로 넘침 · 콘솔 오류 · 40px 미만 터치 대상 · 미리보기 유무를 보고하고, 가사 싱크 탭이 터치로 동작하는지 확인한다.
// 실행: npm run check:mobile  (웹 5173 · API 4000 개발 서버가 떠 있어야 함)

import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, request, webkit, type APIRequestContext, type Page } from '@playwright/test';

const BASE = process.env.CHECK_BASE_URL ?? 'http://localhost:5173';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(OUT, { recursive: true });

function makeWav(seconds: number): Buffer {
  const rate = 44100;
  const dataBytes = Math.round(seconds * rate) * 4;
  const b = Buffer.alloc(44 + dataBytes);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + dataBytes, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(dataBytes, 40);
  return b;
}

type Json = any;
async function ok(res: Awaited<ReturnType<APIRequestContext['get']>>, what: string): Promise<Json> {
  if (!res.ok()) throw new Error(`${what} 실패: ${res.status()} ${await res.text()}`);
  return res.status() === 204 ? null : res.json();
}

async function uploadTrack(api: APIRequestContext, name: string) {
  const body = makeWav(8);
  const t = await ok(await api.post('/api/tracks/upload-url', { data: { filename: `${name}.wav`, mimeType: 'audio/wav', sizeBytes: body.length } }), 'upload-url');
  await ok(await api.put(t.url, { data: body, headers: t.headers }), 'PUT');
  const done = await ok(await api.post('/api/tracks/complete', { data: { key: t.key, filename: `${name}.wav` } }), 'complete');
  return done.track.id as string;
}

async function createProject(api: APIRequestContext, title: string, kind: 'playlist' | 'lyrics', trackIds: string[]) {
  const p = await ok(await api.post('/api/projects', { data: { title, kind } }), 'project create');
  const id = p.project.id as string;
  await ok(await api.post(`/api/projects/${id}/tracks`, { data: { trackIds } }), 'add tracks');
  return id;
}

interface PageReport {
  device: string;
  page: string;
  overflow: string | null;
  consoleErrors: string[];
  small: string[];
  preview: boolean | null;
  extra: string[];
}

async function inspect(page: Page, device: string, label: string, editor: boolean, errors: string[]): Promise<PageReport> {
  await page.waitForTimeout(800);
  const vw = page.viewportSize()!.width;
  const data = await page.evaluate(() => {
    const name = (el: Element) =>
      (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('title') || el.getAttribute('placeholder') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
    const small: string[] = [];
    for (const el of document.querySelectorAll('button, a[href], input, select, textarea, [role=button], [role=tab], [role=radio]')) {
      // 라벨 안의 체크박스는 라벨 줄 전체가 누르는 자리라서 라벨 크기로 잰다
      const label = (el as HTMLInputElement).type === 'checkbox' ? el.closest('label') : null;
      const r = (label ?? el).getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
      if ((el as HTMLInputElement).type === 'hidden') continue;
      if (r.width < 40 || (label && r.height < 40)) small.push(`${name(el)} <${el.tagName.toLowerCase()}> ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const canvas = [...document.querySelectorAll('canvas')].some((c) => {
      const r = c.getBoundingClientRect();
      return r.width > 100 && r.height > 50;
    });
    return { sw: document.documentElement.scrollWidth, small, canvas };
  });
  await page.screenshot({ path: path.join(OUT, `${device.replace(/\s+/g, '')}-${label.replace(/[^\w가-힣]+/g, '_')}.png`), fullPage: true });
  const report: PageReport = {
    device,
    page: label,
    overflow: data.sw > vw ? `scrollWidth ${data.sw} > ${vw}` : null,
    consoleErrors: [...errors],
    small: [...new Set(data.small)],
    preview: editor ? data.canvas : null,
    extra: []
  };
  errors.length = 0;
  return report;
}

async function main() {
  const email = `mobile-check-${Date.now()}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const trackIds: string[] = [];
  const projectIds: string[] = [];
  const reports: PageReport[] = [];

  try {
    await ok(await api.post('/api/auth/register', { data: {email, password, agreeTerms: true, agreePrivacy: true, agreeAge: true } }), '가입');
    // 이 스크립트가 만든 테스트 계정: 업로드 권리 동의 (동의 전에는 업로드가 막힌다)
    await ok(await api.post('/api/auth/upload-consent', { data: { version: 1 } }), '업로드 동의');
    const tag = Date.now().toString(36);
    for (const n of ['a', 'b', 'c']) trackIds.push(await uploadTrack(api, `[확인용] 곡 ${n} ${tag}`));
    const playlistId = await createProject(api, '[확인용] 플레이리스트', 'playlist', trackIds.slice(0, 2));
    const lyricsId = await createProject(api, '[확인용] 가사 영상', 'lyrics', [trackIds[2]]);
    projectIds.push(playlistId, lyricsId);
    const lp = (await ok(await api.get(`/api/projects/${lyricsId}`), 'get lyrics')).project;
    const settings = lp.settings;
    settings.lyricsLayer.lines = ['첫 번째 줄이에요', '두 번째 줄이에요', '세 번째 줄이에요', '네 번째 줄이에요'].map((text) => ({ time: null, text, translation: '' }));
    await ok(await api.patch(`/api/projects/${lyricsId}`, { data: { settings } }), 'lyrics patch');
    const storageState = await api.storageState();

    const targets = [
      { name: 'iPhone 13 (WebKit)', browser: webkit, device: devices['iPhone 13'] },
      { name: 'Pixel 7 (Chromium)', browser: chromium, device: devices['Pixel 7'] }
    ];
    for (const t of targets) {
      const browser = await t.browser.launch();
      const ctx = await browser.newContext({ ...t.device, storageState, baseURL: BASE });
      await ctx.addInitScript('window.__name = (f) => f;'); // tsx 가 넣는 __name 보조 함수
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));

      const visit = async (url: string, label: string, editor: boolean) => {
        await page.goto(url, { waitUntil: 'networkidle' }).catch(() => {});
        reports.push(await inspect(page, t.name, label, editor, errors));
      };
      await visit('/', '/ (홈)', false);
      await visit('/projects', '/projects', false);
      for (const [id, lbl, lyrics] of [[playlistId, '플레이리스트', false], [lyricsId, '가사', true]] as const) {
        await visit(`/projects/${id}`, `/projects/${lbl}`, true);
        const tabs = lyrics ? ['곡 · 가사', '디자인', '곡 설정'] : ['곡', '디자인', '곡 설정'];
        for (const tab of tabs) {
          const btn = page.getByRole('navigation', { name: '편집 패널' }).getByRole('button', { name: tab, exact: true });
          try {
            await btn.tap({ timeout: 5000 });
            reports.push(await inspect(page, t.name, `/projects/${lbl} [탭: ${tab}]`, true, errors));
          } catch (e) {
            reports.push({ device: t.name, page: `/projects/${lbl} [탭: ${tab}]`, overflow: null, consoleErrors: [], small: [], preview: null, extra: [`탭 버튼을 누르지 못함: ${(e as Error).message.split('\n')[0]}`] });
          }
        }
        if (lyrics) await syncCheck(page, api, lyricsId, reports, t.name);
      }
      await visit(`/projects/${playlistId}/export`, '/projects/export', false);
      await visit('/trash', '/trash', false);
      await browser.close();
    }
  } finally {
    // 정리: 프로젝트·곡을 휴지통으로 보낸 뒤 영구 삭제
    const left: string[] = [];
    for (const id of projectIds) {
      await api.delete(`/api/projects/${id}`).catch(() => {});
      const r = await api.delete(`/api/trash/projects/${id}`).catch(() => null);
      if (!r?.ok()) left.push(`project ${id}`);
    }
    for (const id of trackIds) {
      await api.delete(`/api/tracks/${id}`).catch(() => {});
      const r = await api.delete(`/api/trash/tracks/${id}`).catch(() => null);
      if (!r?.ok()) left.push(`track ${id}`);
    }
    console.log(left.length ? `\n[정리 실패] ${left.join(', ')}` : '\n[정리] 테스트 데이터 삭제 완료');
    await api.dispose();
  }

  print(reports);
  if (reports.some((r) => r.overflow || r.consoleErrors.length || r.extra.length)) process.exitCode = 1;
}

/** 가사 편집기: 실제 탭(터치)으로 싱크 시작 → "지금!" → 첫 줄에 시간이 생겼는지 */
async function syncCheck(page: Page, api: APIRequestContext, lyricsId: string, reports: PageReport[], device: string) {
  const r: PageReport = { device, page: '가사 싱크 터치', overflow: null, consoleErrors: [], small: [], preview: null, extra: [] };
  reports.push(r);
  try {
    const nav = page.getByRole('navigation', { name: '편집 패널' });
    await nav.getByRole('button', { name: '곡 · 가사', exact: true }).tap();
    await page.getByRole('button', { name: /싱크 맞추기|처음부터 다시 맞추기/ }).first().tap({ timeout: 5000 });
    const now = page.getByRole('button', { name: /지금!/ });
    await now.waitFor({ timeout: 5000 });
    await page.waitForTimeout(700);
    await now.tap();
    await page.waitForTimeout(400);
    const progress = await page.getByRole('group', { name: '싱크 맞추기' }).innerText();
    const m = progress.match(/(\d+)\/(\d+)/);
    if (!m || m[1] === '1') r.extra.push(`실패: "지금!" 탭이 기록되지 않음 (진행 표시 ${m ? `${m[1]}/${m[2]}` : '확인 불가'})`);
    await page.getByRole('button', { name: '끝내기' }).tap();
    await page.waitForTimeout(2500); // 자동 저장 대기
    const saved = (await (await api.get(`/api/projects/${lyricsId}`)).json()).project.settings.lyricsLayer.lines[0];
    if (saved?.time == null) r.extra.push('실패: 첫 줄에 시간이 저장되지 않음');
    else r.extra.push(`확인: 첫 줄 time = ${saved.time}`);
  } catch (e) {
    r.extra.push(`실패: ${(e as Error).message.split('\n')[0]}`);
  }
}

function print(reports: PageReport[]) {
  let device = '';
  for (const r of reports) {
    if (r.device !== device) {
      device = r.device;
      console.log(`\n=== ${device} ===`);
    }
    const flags: string[] = [];
    if (r.overflow) flags.push(`가로 넘침(${r.overflow})`);
    if (r.consoleErrors.length) flags.push(`콘솔 오류 ${r.consoleErrors.length}건`);
    if (r.small.length) flags.push(`40px 미만 ${r.small.length}개`);
    if (r.preview === false) flags.push('미리보기 캔버스 없음');
    console.log(`- ${r.page}: ${flags.length ? flags.join(' / ') : 'OK'}${r.preview ? ' (미리보기 있음)' : ''}`);
    for (const e of r.consoleErrors) console.log(`    콘솔: ${e}`);
    for (const s of r.small) console.log(`    좁음: ${s}`);
    for (const x of r.extra) console.log(`    ${x}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
