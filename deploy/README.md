# OutPaly 배포 안내 (무료 범위)

인터넷에 올리는 방법을 정리한 문서예요. 계정 만들기·결제 정보 입력·서버 접속 키 관리는 직접 하고, 나머지는 이 폴더의 파일로 한 번에 띄워요.

## 무엇이 필요한가

OutPaly 는 네 가지가 함께 돌아야 해요.

| 구성 | 하는 일 | 무게 |
|---|---|---|
| 웹(Caddy) | 화면 파일 제공, `/api` 연결, HTTPS 인증서 자동 발급 | 가벼움 |
| API | 로그인·프로젝트·업로드 | 가벼움 |
| Worker | FFmpeg 로 MP4 만들기 | **CPU 를 많이 씀** (1시간 플레이리스트 = 몇 분) |
| PostgreSQL + 파일 저장 공간 | 데이터와 올린 파일·만든 MP4 | 디스크가 넉넉해야 함 |

그래서 "잠자는" 무료 웹 호스팅(요청이 없으면 꺼지는 곳)보다는 **계속 켜져 있는 가상 서버 한 대**가 맞아요.

## 무료 선택지 (2026년 12월 확인)

| 선택지 | 비용 | 장점 | 주의 |
|---|---|---|---|
| **A. Oracle Cloud Always Free (ARM 서버)** — 추천 | 계속 무료 | 기간 제한 없음. 디스크 200GB. 이 구성을 그대로 올릴 수 있음 | 2026년에 무료 ARM 사양이 2코어·12GB 로 줄었다는 보도가 있음(공식 문서는 확인 필요). 가입 때 카드 인증. 인기 지역은 "용량 부족"으로 서버가 바로 안 만들어질 수 있음 |
| B. AWS 새 계정 무료 플랜 | 크레딧 $100~200, **6개월** | AWS 경험 | 2025-07-15 이후 새 계정은 예전 "12개월 무료 EC2" 가 없고 크레딧을 씀. 6개월(또는 크레딧 소진) 뒤에는 유료로 바꾸거나 계정이 닫힘 → "계속 무료"는 아님 |
| C. 지금 이 PC + Cloudflare Quick Tunnel | 무료 | 계정·도메인 없이 바로 주소가 생김 (핸드폰·친구에게 보여 주기) | PC 가 켜져 있어야 함. 주소가 실행할 때마다 바뀜. 동시 요청 200개 제한. Cloudflare 는 **시험용**이라고 안내함 |

도메인이 생기면(유료, 나중에) A·B 어디든 `SITE_ADDRESS` 만 바꾸면 HTTPS 가 자동으로 붙어요. 도메인 없이도 `서버IP.sslip.io` 같은 무료 이름으로 HTTPS 를 쓸 수 있어요.

## A. 서버 한 대에 올리기 (Oracle·AWS 공통)

1. 서버 만들기: Ubuntu 24.04, ARM 이든 x86 이든 됨. 방화벽(보안 목록)에서 **80, 443 포트 열기**
2. 서버에 Docker 설치 (Docker 공식 설치 안내를 따름)
3. 코드 받기: `git clone <이 저장소> /opt/outpaly && cd /opt/outpaly`
4. 설정 파일 만들기
   ```sh
   cp deploy/.env.production.example deploy/.env.production
   # 아래 두 값을 넣는다 (화면에 찍지 말고 바로 파일에 넣기)
   echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)" >> deploy/.env.production
   echo "STORAGE_SECRET=$(openssl rand -hex 32)" >> deploy/.env.production
   # WEB_ORIGIN, SITE_ADDRESS 는 주소에 맞게 고친다 (예: https://203-0-113-7.sslip.io / 203-0-113-7.sslip.io)
   ```
5. 띄우기
   ```sh
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d --build
   ```
   처음에는 이미지 빌드에 몇 분 걸려요. DB 마이그레이션은 자동으로 해요.
6. 확인: 이 PC 에서
   ```sh
   CHECK_BASE_URL=https://내주소 npx tsx tools/mobile-check/smoke.ts
   ```
   가입 → 업로드 → MP4 렌더 → 다운로드 → 탈퇴까지 돌려 보고 결과를 보여 줘요. 테스트 계정은 끝나면 지워요.
7. 백업: `deploy/backup.sh` 를 매일 cron 으로 (DB 와 올린 파일을 날짜별로, 14일 보관). 백업은 다른 곳에도 복사해 두세요.

새 버전 올리기: `git pull` 후 5번 명령을 다시 실행.

## C. 지금 이 PC 로 잠깐 공개하기 (시험용, Windows)

1. 처음 한 번: cloudflared 설치 (PowerShell)
   ```powershell
   winget install --id Cloudflare.cloudflared
   ```
   설치 뒤 PowerShell 창을 새로 열어요.
2. 개발 서버(`npm run dev`)가 켜져 있으면 끄기 (같은 포트를 씀)
3. 창 1 — 임시 주소 만들기
   ```powershell
   cloudflared tunnel --url http://localhost:4173
   ```
   출력에 나오는 `https://…….trycloudflare.com` 주소를 복사해요. 이 창은 켜 둬요.
4. 창 2 — OutPaly 를 운영 모드로 띄우기 (방금 주소를 그대로)
   ```powershell
   cd C:workplaceOutPaly
   npm run serve:public -- https://…….trycloudflare.com
   ```
5. 핸드폰·다른 사람에게 그 주소를 보내면 끝. 끌 때는 두 창에서 Ctrl+C
6. (선택) 확인: `$env:CHECK_BASE_URL="https://…….trycloudflare.com"; npx tsx tools/mobile-check/smoke.ts`

주의
- 주소는 cloudflared 를 켤 때마다 바뀌어요 (바뀌면 4번을 새 주소로 다시).
- PC 가 꺼지거나 잠들면 접속이 끊겨요.
- 데이터는 개발 때와 같은 DB·파일을 써요 (내 계정과 프로젝트가 그대로 보여요).
- 메일 설정(`SMTP_URL`)이 없으면 운영 모드에서는 인증·비밀번호 재설정 메일이 나가지 않아요.
- 누구나 주소를 알면 들어올 수 있어요. 오래 켜 두지 말고, 시연이 끝나면 꺼 주세요.

## 공개 전에 확인할 것

- [ ] 이용약관·개인정보 처리방침의 운영자·보호책임자·연락처 채우기 (`apps/web/src/features/legal/legal-text.tsx`), 서버 업체 적기, 전문가 검토
- [ ] `.env.production` 은 서버에만 두고 git 에 올리지 않기 (이미 `.gitignore` 에 있음)
- [ ] 백업이 실제로 복원되는지 한 번 해 보기
- [ ] 화면 글꼴을 Google Fonts 대신 직접 제공할지 결정 (처리방침 4항)
