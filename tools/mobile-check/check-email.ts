// 이메일 인증·비밀번호 재설정을 실제 화면으로 따라가 본다 (개발 서버: 메일은 .storage/dev-mail/ 에 파일로 남는다).
// 실행: npx tsx tools/mobile-check/check-email.ts   테스트 계정은 끝나면 탈퇴로 지운다.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, request } from '@playwright/test';

const BASE = process.env.CHECK_BASE_URL ?? 'http://localhost:5173';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAIL_DIR = path.join(ROOT, '.storage', 'dev-mail');
const OUT = path.join(ROOT, 'tools', 'mobile-check', 'out');
const ok = (msg: string) => console.log(`✓ ${msg}`);

/** 이 주소로 온 마지막 메일 안의 링크 */
function linkFor(email: string, kind: string): string {
  const safe = email.replace(/[^\w.@-]/g, '_');
  const files = readdirSync(MAIL_DIR).filter((f) => f.endsWith(`${safe}.txt`)).sort();
  for (const f of files.reverse()) {
    const m = new RegExp(`https?://\\S+/${kind}#token=[\\w-]+`).exec(readFileSync(path.join(MAIL_DIR, f), 'utf8'));
    if (m) return m[0].replace(/^https?:\/\/[^/]+/, BASE);
  }
  throw new Error(`${email} 의 ${kind} 메일이 없음`);
}

async function main() {
  const email = `email-check-${Date.now()}@example.test`;
  const password = randomBytes(12).toString('base64url');
  const newPassword = randomBytes(12).toString('base64url');
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, baseURL: BASE })).newPage();
  try {
    // 1) 화면에서 가입
    await page.goto('/signup');
    await page.getByLabel('이메일').fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await page.getByLabel('모두 동의해요').check();
    await page.getByRole('button', { name: '가입하기' }).click();
    await page.waitForURL(BASE + '/');
    await page.getByText('이메일 인증이 필요해요.').waitFor();
    await page.screenshot({ path: path.join(OUT, 'email-1-banner.png') });
    ok('가입 후 "이메일 인증이 필요해요" 안내');

    // 2) 메일 링크로 인증
    await page.goto(linkFor(email, 'verify-email'));
    await page.getByText('이메일 인증을 마쳤어요.').waitFor();
    if (page.url().includes('token=')) throw new Error('주소에 토큰이 남아 있음');
    await page.screenshot({ path: path.join(OUT, 'email-2-verified.png') });
    await page.getByRole('link', { name: '홈으로' }).click();
    await page.waitForTimeout(500);
    if (await page.getByText('이메일 인증이 필요해요.').count()) throw new Error('인증 후에도 안내가 보임');
    ok('메일 링크로 인증 → 안내가 사라짐, 주소의 토큰도 지움');

    // 3) 로그아웃 → 비밀번호 찾기
    await page.getByRole('button', { name: '로그아웃' }).click();
    // 로그아웃이 끝나 설명 페이지가 뜰 때까지 (실제 사용 흐름: 설명 페이지 → 로그인)
    await page.getByText('3단계로 끝나요').waitFor();
    ok('로그아웃 → 설명 페이지');
    await page.getByRole('link', { name: '로그인', exact: true }).first().click();
    await page.getByRole('link', { name: '비밀번호를 잊었어요' }).click();
    // 로그인 화면에도 '이메일' 칸이 있으니 새 화면이 뜬 뒤에 입력한다
    await page.getByRole('heading', { name: '비밀번호 찾기' }).waitFor();
    await page.getByLabel('이메일').fill(email);
    await page.getByRole('button', { name: '재설정 링크 받기' }).click();
    await page.getByText(/로 가입돼 있다면 메일을 보냈어요/).waitFor();
    await page.screenshot({ path: path.join(OUT, 'email-3-forgot.png') });
    ok('비밀번호 찾기 요청');

    // 4) 메일 링크로 새 비밀번호
    await page.goto(linkFor(email, 'reset-password'));
    await page.getByLabel('새 비밀번호', { exact: true }).fill(newPassword);
    await page.getByLabel('새 비밀번호 확인').fill(newPassword);
    await page.getByRole('button', { name: '비밀번호 바꾸기' }).click();
    await page.getByText('비밀번호를 바꿨어요.').waitFor();
    await page.screenshot({ path: path.join(OUT, 'email-4-reset.png') });
    ok('메일 링크로 새 비밀번호');

    // 5) 새 비밀번호로 로그인
    await page.getByRole('link', { name: '로그인하기' }).click();
    await page.getByRole('heading', { name: '로그인' }).waitFor();
    await page.getByLabel('이메일').fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await page.waitForURL(BASE + '/');
    ok('새 비밀번호로 로그인');
  } finally {
    await page.screenshot({ path: path.join(OUT, 'email-last.png') }).catch(() => {});
    await browser.close();
    // 정리: 새 비밀번호(실패했으면 처음 비밀번호)로 탈퇴
    for (const pw of [newPassword, password]) {
      const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
      if ((await api.post('/api/auth/login', { data: { email, password: pw } })).ok()) {
        const r = await api.delete('/api/auth/me', { data: { password: pw, confirm: '탈퇴' } });
        console.log(r.status() === 204 ? '✓ 테스트 계정 탈퇴' : `! 탈퇴 실패 ${r.status()}`);
        await api.dispose();
        break;
      }
      await api.dispose();
    }
  }
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exitCode = 1;
});
