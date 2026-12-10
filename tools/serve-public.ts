// 이 PC 를 운영 모드로 띄운다 (Cloudflare 임시 주소 등으로 잠깐 공개할 때).
//   npm run serve:public -- https://xxxx.trycloudflare.com
// - 화면을 빌드하고, API·렌더 Worker·화면 서버(4173)를 NODE_ENV=production 으로 띄운다
// - 주소(WEB_ORIGIN)는 쿠키·출처 검사에 쓰이므로 터널 주소와 정확히 같아야 한다
// - 개발 서버(npm run dev)와 같은 포트를 쓰므로 먼저 개발 서버를 꺼야 한다
// - 데이터(DB·.storage)는 개발 때와 같은 것을 쓴다
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';

const origin = process.argv[2]?.replace(/\/+$/, '');
if (!origin || !/^https?:\/\/[^/]+$/.test(origin)) {
  console.error('사용법: npm run serve:public -- https://xxxx.trycloudflare.com   (끝에 / 없이 주소만)');
  process.exit(1);
}

const portBusy = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });
for (const port of [4000, 4173]) {
  if (await portBusy(port)) {
    console.error(`포트 ${port} 를 이미 쓰고 있어요. 개발 서버(npm run dev)나 이전 실행을 먼저 꺼 주세요.`);
    process.exit(1);
  }
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
  spawn(npm, args, { stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } });

console.log('화면 빌드 중…');
const build = run(['run', 'build:web']);
const code = await new Promise<number>((r) => build.on('close', (c) => r(c ?? 1)));
if (code !== 0) process.exit(code);

const env = {
  NODE_ENV: 'production',
  WEB_ORIGIN: origin,
  // 이번 실행용 서명 키 (껐다 켜면 바뀌고, 그 전에 받은 업로드 주소만 무효가 된다)
  STORAGE_SECRET: process.env.STORAGE_SECRET ?? randomBytes(32).toString('hex')
};
const children = [
  run(['start', '-w', '@outpaly/api'], env),
  run(['start', '-w', '@outpaly/worker'], env),
  run(['run', 'preview', '-w', '@outpaly/web', '--', '--port', '4173', '--strictPort'], env)
];
console.log(`\n공개 주소: ${origin}\n끄려면 Ctrl+C\n`);
const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
