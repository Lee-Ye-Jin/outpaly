// PC 화면 둘러보기: 1440x900 (Chromium) 에서 주요 화면을 찍는다. 라이트가 기본, `dark` 를 주면 다크.
// 실행: npx tsx tools/mobile-check/explore-desktop.ts [dark]   (웹 5173 · API 4000 개발 서버가 떠 있어야 함)
// 결과: tools/mobile-check/out/desk-*.png. 테스트 계정·데이터는 끝나면 지운다.

import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, request, type APIRequestContext, type Page } from '@playwright/test';

const BASE = process.env.CHECK_BASE_URL ?? 'http://localhost:5173';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(OUT, { recursive: true });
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

let shot = 0;
async function snap(page: Page, label: string, fullPage = false) {
  await page.waitForTimeout(600);
  const file = path.join(OUT, `desk-${theme}-${String(++shot).padStart(2, '0')}-${label.replace(/[^\w가-힣]+/g, '_')}.png`);
  await page.screenshot({ path: file, fullPage });
  console.log(file);
}

async function main() {
  const email = `desktop-explore-${Date.now()}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const trackIds: string[] = [];
  const projectIds: string[] = [];
  const viewport = { width: 1440, height: 900 };
  try {
    await ok(await api.post('/api/auth/register', { data: {email, password, agreeTerms: true, agreePrivacy: true, agreeAge: true } }), '가입');
    await ok(await api.post('/api/auth/upload-consent', { data: { version: 1 } }), '업로드 동의');
    const tag = Date.now().toString(36);
    trackIds.push(await uploadTrack(api, `[확인용] 첫 곡 ${tag}`, 40));
    trackIds.push(await uploadTrack(api, `[확인용] 둘째 곡 ${tag}`, 20));

    const lp = (await ok(await api.post('/api/projects', { data: { title: '[확인용] 가사 영상', kind: 'lyrics' } }), 'project')).project;
    projectIds.push(lp.id);
    await ok(await api.post(`/api/projects/${lp.id}/tracks`, { data: { trackIds: [trackIds[0]] } }), 'add');
    const s = lp.settings;
    const L = [
      ['真面目に見つめた 君が恋しい', '마지메니 미츠메타 키미가 코이시이', '진지하게 바라봤던 네가 그리워'],
      ['でんぐり返しの日々', '덴구리가에시노 히비', '뒤죽박죽인 나날']
    ];
    s.lyricsLayer.lines = Array.from({ length: 12 }, (_, i) => {
      const [text, pronunciation, translation] = L[i % 2]!;
      return { time: 2 + i * 3, text, pronunciation, translation, ...(i === 6 ? { background: { ...s.background, color: '#1F2A44' } } : {}) };
    });
    s.lyricsLayer.showPronunciation = true;
    s.lyricsLayer.showTranslation = true;
    await ok(await api.patch(`/api/projects/${lp.id}`, { data: { settings: s } }), 'lyrics patch');
    const pp = (await ok(await api.post('/api/projects', { data: { title: '[확인용] 플레이리스트', kind: 'playlist' } }), 'project')).project;
    projectIds.push(pp.id);
    await ok(await api.post(`/api/projects/${pp.id}/tracks`, { data: { trackIds } }), 'add');

    const browser = await chromium.launch();
    // 로그인 전
    const guest = await browser.newContext({ viewport, baseURL: BASE });
    await guest.addInitScript(themeInit);
    const gp = await guest.newPage();
    await gp.goto('/', { waitUntil: 'networkidle' });
    await snap(gp, '설명페이지', true);
    await gp.goto('/login', { waitUntil: 'networkidle' });
    await snap(gp, '로그인');
    await gp.goto('/signup', { waitUntil: 'networkidle' });
    await gp.getByLabel('이메일').fill(`guest-${Date.now()}@example.test`);
    await gp.getByLabel('비밀번호', { exact: true }).fill('some long password');
    await gp.getByRole('button', { name: '가입하기' }).click();
    await snap(gp, '가입-동의없이');
    console.log((await gp.getByText('이용약관에 동의해 주세요.').count()) ? '[확인] 동의 없이 가입 막힘' : '[문제] 동의 오류가 안 보임');
    await gp.getByLabel('모두 동의해요').check();
    await snap(gp, '가입-모두동의');
    await gp.goto('/terms', { waitUntil: 'networkidle' });
    await snap(gp, '이용약관', true);
    await gp.goto('/privacy', { waitUntil: 'networkidle' });
    await snap(gp, '개인정보처리방침', true);
    await guest.close();

    // 로그인 후
    const ctx = await browser.newContext({ viewport, baseURL: BASE, storageState: await api.storageState() });
    await ctx.addInitScript('window.__name = (f) => f;');
    await ctx.addInitScript(themeInit);
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
    for (const [url, label] of [
      ['/', '홈'],
      ['/projects', '프로젝트'],
      ['/music', '내음악'],
      ['/trash', '휴지통']
    ] as const) {
      await page.goto(url, { waitUntil: 'networkidle' });
      await snap(page, label);
    }
    await page.goto(`/projects/${lp.id}`, { waitUntil: 'networkidle' });
    await snap(page, '편집기-가사');
    await page.getByRole('button', { name: '2번 줄 고치기 도구', exact: true }).click();
    await snap(page, '편집기-가사-줄도구');
    const tabs = page.getByRole('tablist', { name: '설정 패널' });
    const songTab = tabs.getByRole('tab').nth(1);
    if (await songTab.count()) {
      await songTab.click();
      await snap(page, '편집기-가사-곡설정탭');
    }
    await page.goto(`/projects/${pp.id}`, { waitUntil: 'networkidle' });
    await snap(page, '편집기-플레이리스트');
    await page.goto(`/projects/${pp.id}/export`, { waitUntil: 'networkidle' });
    await snap(page, 'MP4만들기');
    // 계정 설정: 이름 바꾸기 → 탈퇴 (이 테스트 계정이 화면에서 지워지는지까지)
    await page.goto('/settings', { waitUntil: 'networkidle' });
    await snap(page, '설정', true);
    await page.getByLabel(/^이름/).fill('확인용 이름');
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await page.getByText('저장했어요.').waitFor({ timeout: 5000 });
    await snap(page, '설정-이름저장');
    await page.getByRole('button', { name: '탈퇴하기…' }).click();
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await page.getByLabel(/라고 입력해 주세요/).fill('탈퇴');
    await snap(page, '설정-탈퇴확인');
    await page.getByRole('button', { name: '모든 데이터 지우고 탈퇴' }).click();
    await page.waitForURL(BASE + '/', { timeout: 10000 });
    await snap(page, '탈퇴후-첫화면');
    const me = await page.request.get('/api/auth/me');
    console.log(me.status() === 401 ? '[확인] 탈퇴 후 로그인 상태 아님' : '[문제] 탈퇴 후에도 로그인 상태');
    await page.waitForTimeout(800);
    console.log(new URL(page.url()).pathname === '/' && (await page.getByText('3단계로 끝나요').count()) > 0 ? '[확인] 탈퇴 후 설명 페이지' : `[문제] 탈퇴 후 주소 ${page.url()}`);
    if (errors.length) console.log('[콘솔 오류]', errors.join(' | '));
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
