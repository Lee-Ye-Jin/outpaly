// 간편 로그인을 실제 화면으로 따라가 본다 (개발 서버의 가짜 로그인 dev 제공자 사용).
// 실행: npx tsx tools/mobile-check/check-oauth.ts   만든 테스트 계정은 끝나면 지운다.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, request, type Page } from '@playwright/test';

const BASE = process.env.CHECK_BASE_URL ?? 'http://localhost:5173';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const ok = (m: string) => console.log(`✓ ${m}`);
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, `oauth-${name}.png`) });

/** 로그인 화면의 "개발용 테스트 로그인" → 가짜 로그인 화면에서 프로필을 채워 돌아온다 */
async function devLogin(page: Page, profile: { id: string; email: string; verified: boolean }) {
  await page.goto('/login');
  await page.getByRole('heading', { name: '로그인' }).waitFor();
  await page.getByRole('link', { name: /개발용 테스트 로그인/ }).click();
  await page.getByRole('heading', { name: '개발용 간편 로그인' }).waitFor();
  await page.getByLabel('고유 ID').fill(profile.id);
  await page.getByLabel('이메일', { exact: true }).fill(profile.email);
  await page.getByLabel('이메일 확인됨').setChecked(profile.verified);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
}

async function main() {
  const tag = Date.now().toString(36);
  const social = { id: `dev-${tag}`, email: `social-${tag}@example.test`, verified: true };
  const existingEmail = `existing-${tag}@example.test`;
  const existingPw = randomBytes(12).toString('base64url');
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, baseURL: BASE })).newPage();
  try {
    // 1) 처음 간편 로그인 → 동의 화면 → 가입
    await page.goto('/login');
    await page.getByRole('link', { name: /개발용 테스트 로그인/ }).waitFor();
    await shot(page, '1-login-buttons');
    await devLogin(page, social);
    await page.getByRole('heading', { name: '거의 다 됐어요' }).waitFor();
    await shot(page, '2-consent');
    await page.getByLabel('모두 동의해요').check();
    await page.getByRole('button', { name: '가입하기' }).click();
    await page.waitForURL(BASE + '/');
    await page.getByText('안녕하세요').waitFor();
    if (await page.getByText('이메일 인증이 필요해요.').count()) throw new Error('확인된 이메일인데 인증 안내가 보임');
    ok('간편 로그인 첫 가입: 동의 화면 → 홈 (이메일 인증 완료 상태)');

    // 2) 설정: 연결된 로그인, 비밀번호 만들기
    await page.goto('/settings');
    await page.getByRole('heading', { name: '연결된 로그인' }).waitFor();
    await page.getByText('연결됨').waitFor();
    await page.getByRole('heading', { name: '비밀번호 만들기' }).waitFor();
    await shot(page, '3-settings');
    // 마지막 로그인 방법은 해제 불가
    await page.getByRole('button', { name: '해제' }).click();
    await page.getByText(/마지막 로그인 방법이라 해제할 수 없어요/).waitFor();
    ok('설정: 연결됨 표시, 비밀번호 만들기, 마지막 로그인 방법 해제 막힘');

    // 3) 로그아웃 → 같은 계정으로 간편 로그인 → 바로 홈
    await page.getByRole('button', { name: '로그아웃' }).click();
    await page.getByText('3단계로 끝나요').waitFor();
    await devLogin(page, social);
    await page.waitForURL(BASE + '/');
    await page.getByText('안녕하세요').waitFor();
    ok('다시 간편 로그인 → 동의 화면 없이 바로 홈');
    await page.request.delete('/api/auth/me', { data: { confirm: '탈퇴' }, headers: { Origin: BASE } });
    ok('간편 가입 계정 탈퇴 (비밀번호 없이 확인 문구로)');

    // 4) 같은 이메일로 이미 가입한 계정 → 합치지 않고 안내
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
    await api.post('/api/auth/register', { data: { email: existingEmail, password: existingPw, agreeTerms: true, agreePrivacy: true, agreeAge: true } });
    await page.goto('/');
    await devLogin(page, { id: `dev-other-${tag}`, email: existingEmail, verified: true });
    await page.getByText(/이 이메일로 이미 가입된 계정이 있어요/).waitFor();
    await shot(page, '4-email-exists');
    ok('같은 이메일의 기존 계정: 로그인 화면에 "설정에서 연결" 안내');

    // 5) 기존 계정으로 로그인 → 설정에서 연결
    await page.getByLabel('이메일').fill(existingEmail);
    await page.getByLabel('비밀번호', { exact: true }).fill(existingPw);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await page.waitForURL(BASE + '/');
    await page.goto('/settings');
    await page.getByRole('link', { name: '연결하기' }).click();
    await page.getByRole('heading', { name: '개발용 간편 로그인' }).waitFor();
    await page.getByLabel('고유 ID').fill(`dev-other-${tag}`);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await page.getByText(/계정을 연결했어요/).waitFor();
    await shot(page, '5-linked');
    ok('기존 계정에 설정에서 연결');
    await page.request.delete('/api/auth/me', { data: { password: existingPw, confirm: '탈퇴' }, headers: { Origin: BASE } });
    await api.dispose();
    ok('정리: 테스트 계정 탈퇴');
  } finally {
    await shot(page, 'last').catch(() => {});
    await browser.close();
  }
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exitCode = 1;
});
