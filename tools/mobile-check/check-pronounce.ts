// 발음 자동 채우기를 실제 화면에서 눌러 본다 (중국어 가사). 테스트 계정은 끝나면 탈퇴로 지운다.
// 실행: npx tsx tools/mobile-check/check-pronounce.ts
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, request } from '@playwright/test';

const BASE = process.env.CHECK_BASE_URL ?? 'http://localhost:5173';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');

async function main() {
  const email = `pronounce-check-${Date.now()}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  try {
    const reg = await api.post('/api/auth/register', { data: { email, password, agreeTerms: true, agreePrivacy: true, agreeAge: true } });
    if (!reg.ok()) throw new Error(`가입 ${reg.status()}`);
    const p = (await (await api.post('/api/projects', { data: { title: '[확인용] 중국어 발음', kind: 'lyrics' } })).json()).project;
    const s = p.settings;
    s.lyricsLayer.lines = [
      { time: 1, text: '月亮代表我的心', pronunciation: '', translation: '' },
      { time: 4, text: '你问我爱你有多深', pronunciation: '', translation: '' },
      { time: 7, text: '我爱你有几分', pronunciation: '내가 쓴 발음', translation: '' }
    ];
    s.lyricsLayer.showPronunciation = true;
    await api.patch(`/api/projects/${p.id}`, { data: { settings: s } });

    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: BASE, storageState: await api.storageState() });
    await ctx.addInitScript('window.__name = (f) => f;');
    const page = await ctx.newPage();
    await page.goto(`/projects/${p.id}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '발음 자동 채우기' }).click();
    await page.getByText(/줄의 발음을 채웠어요|채울 줄이 없어요/).waitFor({ timeout: 15000 });
    await page.waitForTimeout(2500); // 자동 저장
    await page.screenshot({ path: path.join(OUT, 'pronounce-zh.png') });
    console.log('안내:', await page.getByText(/줄의 발음을 채웠어요|채울 줄이 없어요/).first().innerText());
    const saved = (await (await api.get(`/api/projects/${p.id}`)).json()).project.settings.lyricsLayer.lines.map((l: { pronunciation: string }) => l.pronunciation);
    console.log('저장된 발음:', JSON.stringify(saved));
    await browser.close();
  } finally {
    await api.delete('/api/auth/me', { data: { password, confirm: '탈퇴' } }).catch(() => {});
    console.log('[정리] 테스트 계정 탈퇴');
    await api.dispose();
  }
}
void main();
