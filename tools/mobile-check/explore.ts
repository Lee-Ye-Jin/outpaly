// 모바일 사용성 탐색: iPhone 13 (WebKit) 화면에서 실제 사용처럼 스크롤·탭하며 보이는 화면을 그대로 찍는다 (fullPage 아님).
// 실행: npx tsx tools/mobile-check/explore.ts [pixel]   (웹 5173 · API 4000 개발 서버가 떠 있어야 함)
// 결과: tools/mobile-check/out/explore-*.png. 테스트 계정·데이터는 끝나면 지운다.

import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, request, webkit, type APIRequestContext, type Page } from '@playwright/test';

const BASE = process.env.CHECK_BASE_URL ?? 'http://localhost:5173';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(OUT, { recursive: true });
const usePixel = process.argv.includes('pixel');
/** dark: 다크 테마로 찍기 (기본은 라이트) */
const theme = process.argv.includes('dark') ? 'dark' : 'light';
const themeInit = `try { localStorage.setItem('outpaly.theme', '${theme}') } catch (e) {}`;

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
  // 소리 크기가 바뀌는 톤 (파형이 보이게)
  for (let i = 0; i < n; i++) {
    const env = 0.2 + 0.6 * Math.abs(Math.sin((i / rate) * 0.7));
    b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 220) * env * 12000), 44 + i * 2);
  }
  return b;
}

const ok = async (res: Awaited<ReturnType<APIRequestContext['get']>>, what: string) => {
  if (!res.ok()) throw new Error(`${what} 실패: ${res.status()} ${await res.text()}`);
  return res.status() === 204 ? null : res.json();
};

async function uploadTrack(api: APIRequestContext, name: string, seconds: number) {
  const body = makeWav(seconds);
  const t = await ok(await api.post('/api/tracks/upload-url', { data: { filename: `${name}.wav`, mimeType: 'audio/wav', sizeBytes: body.length } }), 'upload-url');
  await ok(await api.put(t.url, { data: body, headers: t.headers }), 'PUT');
  return (await ok(await api.post('/api/tracks/complete', { data: { key: t.key, filename: `${name}.wav` } }), 'complete')).track.id as string;
}

const JP = [
  ['真面目に見つめた 君が恋しい', '마지메니 미츠메타 키미가 코이시이', '진지하게 바라봤던 네가 그리워'],
  ['でんぐり返しの日々', '덴구리가에시노 히비', '뒤죽박죽인 나날'],
  ['可哀想なふりをして 嘘をついた夜も', '카와이소오나 후리오 시테 우소오 츠이타 요루모', '불쌍한 척하며 거짓말을 했던 밤도'],
  ['こころをゆすぶりすぎて', '코코로오 유스부리스기테', '마음을 너무 흔들어서']
];

let shot = 0;
async function snap(page: Page, label: string) {
  await page.waitForTimeout(500);
  const file = path.join(OUT, `explore-${theme}-${String(++shot).padStart(2, '0')}-${label.replace(/[^\w가-힣]+/g, '_')}.png`);
  await page.screenshot({ path: file });
  console.log(file);
}

/** 화면에서 세로로 스크롤되는 가장 큰 영역을 dy 만큼 스크롤 (손가락으로 밀기와 같은 결과) */
async function scrollMain(page: Page, dy: number, near?: string) {
  await page.evaluate(
    ({ dy, near }) => {
      const all = [...document.querySelectorAll<HTMLElement>('*')].filter((e) => {
        const cs = getComputedStyle(e);
        return /(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4 && e.clientHeight > 80;
      });
      let target = all.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0];
      if (near) {
        const el = [...document.querySelectorAll<HTMLElement>('*')].find((e) => e.textContent?.trim() === near);
        target = all.find((s) => el && s.contains(el)) ?? target;
      }
      if (target) target.scrollBy(0, dy);
      else window.scrollBy(0, dy);
    },
    { dy, near }
  );
}

async function main() {
  const email = `mobile-explore-${Date.now()}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const trackIds: string[] = [];
  const projectIds: string[] = [];
  try {
    await ok(await api.post('/api/auth/register', { data: {email, password, agreeTerms: true, agreePrivacy: true, agreeAge: true } }), '가입');
    await ok(await api.post('/api/auth/upload-consent', { data: { version: 1 } }), '업로드 동의');
    const tag = Date.now().toString(36);
    trackIds.push(await uploadTrack(api, `[확인용] 긴 제목의 노래 이름이 여기에 들어갑니다 ${tag}`, 60));
    trackIds.push(await uploadTrack(api, `[확인용] 둘째 곡 ${tag}`, 20));
    trackIds.push(await uploadTrack(api, `[확인용] 셋째 곡 ${tag}`, 25));

    const lp = (await ok(await api.post('/api/projects', { data: { title: '[확인용] 가사 영상', kind: 'lyrics' } }), 'project')).project;
    projectIds.push(lp.id);
    await ok(await api.post(`/api/projects/${lp.id}/tracks`, { data: { trackIds: [trackIds[0]] } }), 'add');
    const s = lp.settings;
    s.lyricsLayer.lines = Array.from({ length: 28 }, (_, i) => {
      const [text, pronunciation, translation] = JP[i % JP.length]!;
      return { time: i < 20 ? 2 + i * 2.5 : null, text, pronunciation, translation };
    });
    s.lyricsLayer.showPronunciation = true;
    s.lyricsLayer.showTranslation = true;
    await ok(await api.patch(`/api/projects/${lp.id}`, { data: { settings: s } }), 'lyrics patch');

    const pp = (await ok(await api.post('/api/projects', { data: { title: '[확인용] 플레이리스트', kind: 'playlist' } }), 'project')).project;
    projectIds.push(pp.id);
    await ok(await api.post(`/api/projects/${pp.id}/tracks`, { data: { trackIds } }), 'add');

    const storageState = await api.storageState();
    const target = usePixel ? { browser: chromium, device: devices['Pixel 7'] } : { browser: webkit, device: devices['iPhone 13'] };
    const browser = await target.browser.launch();
    const ctx = await browser.newContext({ ...target.device, storageState, baseURL: BASE });
    await ctx.addInitScript('window.__name = (f) => f;');
    await ctx.addInitScript(themeInit);
    const page = await ctx.newPage();
    // 로그인 전 첫 화면 (설명 페이지)
    const guest = await browser.newContext({ ...target.device, baseURL: BASE });
    await guest.addInitScript(themeInit);
    const gp = await guest.newPage();
    await gp.goto('/', { waitUntil: 'networkidle' });
    await snap(gp, '로그인전-첫화면');
    await gp.evaluate(() => window.scrollBy(0, 900));
    await snap(gp, '로그인전-아래');
    await gp.evaluate(() => window.scrollBy(0, 1800));
    await snap(gp, '로그인전-더아래');
    await gp.goto('/login', { waitUntil: 'networkidle' });
    await snap(gp, '로그인화면');
    await gp.goto('/signup', { waitUntil: 'networkidle' });
    await snap(gp, '가입화면');
    await gp.evaluate(() => window.scrollBy(0, 600));
    await snap(gp, '가입화면-아래');
    await gp.goto('/privacy', { waitUntil: 'networkidle' });
    await snap(gp, '개인정보처리방침');
    await guest.close();
    page.on('pageerror', (e) => console.log('pageerror', e.message));

    // ---- 가사 영상 편집기 ----
    await page.goto(`/projects/${lp.id}`, { waitUntil: 'networkidle' });
    await snap(page, '가사-처음');
    await scrollMain(page, 400);
    await snap(page, '가사-아래로-400');
    await scrollMain(page, 1200);
    await snap(page, '가사-아래로-더');
    // 타임라인 펼치기 → 가사 블록 끌기 → 접기
    const tlBtn = page.getByRole('button', { name: /^타임라인/ });
    if (await tlBtn.count()) {
      await tlBtn.first().tap();
      await snap(page, '가사-타임라인-펼침');
      await scrollMain(page, 600);
      await snap(page, '가사-타임라인-펼친채-목록스크롤');
      await tlBtn.first().tap();
    } else console.log('[문제] 타임라인 펼치기 버튼 없음');
    // 줄 도구 열기
    await scrollMain(page, -5000);
    const tools = page.getByRole('button', { name: '2번 줄 고치기 도구', exact: true });
    if (await tools.count()) {
      await tools.tap();
      await snap(page, '가사-2번줄-도구');
    }
    // 디자인 탭
    const nav = page.getByRole('navigation', { name: '편집 패널' });
    await nav.getByRole('button', { name: '디자인', exact: true }).tap();
    await snap(page, '가사-디자인');
    // 디자인 탭에서 타임라인을 펼쳤다 접어도 디자인 탭에 그대로 있어야 한다
    const tl2 = page.getByRole('button', { name: /^타임라인/ }).first();
    await tl2.tap();
    await snap(page, '가사-디자인-타임라인-펼침');
    await tl2.tap();
    const pressed = await nav.getByRole('button', { name: '디자인', exact: true }).getAttribute('aria-pressed');
    if (pressed !== 'true') console.log('[문제] 타임라인을 펼쳤다 접으니 디자인 탭에서 벗어남');
    await snap(page, '가사-디자인-타임라인-접음');
    await scrollMain(page, 800);
    await snap(page, '가사-디자인-아래');
    // 미리보기 크게
    await nav.getByRole('button', { name: '곡 · 가사', exact: true }).tap();
    const big = page.getByRole('button', { name: '크게', exact: true });
    if (await big.count()) {
      await big.first().tap();
      await snap(page, '가사-미리보기-크게');
      await page.getByRole('button', { name: '작게' }).first().tap({ timeout: 3000 }).catch(() => console.log('[문제] 크게 본 뒤 작게 버튼을 누를 수 없음'));
    }
    // 가로 화면
    await page.setViewportSize({ width: target.device.viewport.height, height: target.device.viewport.width });
    await snap(page, '가사-가로화면');
    const bigL = page.getByRole('button', { name: '크게', exact: true });
    if (await bigL.count()) {
      await bigL.first().tap();
      await snap(page, '가사-가로-크게');
      await page.getByRole('button', { name: '작게', exact: true }).first().tap({ timeout: 3000 }).catch(() => console.log('[문제] 가로 크게 → 작게 버튼 없음'));
      await snap(page, '가사-가로-작게로-돌아옴');
    } else console.log('[문제] 가로 화면에 크게 버튼 없음');
    await page.setViewportSize(target.device.viewport);

    // ---- 플레이리스트 편집기 ----
    await page.goto(`/projects/${pp.id}`, { waitUntil: 'networkidle' });
    await snap(page, '플리-처음');
    await scrollMain(page, 500);
    await snap(page, '플리-아래로');
    await page.goto('/settings', { waitUntil: 'networkidle' });
    await snap(page, '설정');
    await scrollMain(page, 900);
    await snap(page, '설정-아래');
    await browser.close();
  } finally {
    for (const id of projectIds) {
      await api.delete(`/api/projects/${id}`).catch(() => {});
      await api.delete(`/api/trash/projects/${id}`).catch(() => {});
    }
    for (const id of trackIds) {
      await api.delete(`/api/tracks/${id}`).catch(() => {});
      await api.delete(`/api/trash/tracks/${id}`).catch(() => {});
    }
    console.log('[정리] 테스트 데이터 삭제');
    await api.dispose();
  }
}

void main();
