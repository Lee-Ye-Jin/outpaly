# OutPaly — Playlist Video Studio

**Create. Mix. Play.** 음악 파일과 배경 이미지로 유튜브용 플레이리스트 영상(MP4)을 만드는 웹 서비스.

> 배포(인터넷에 올리기): [deploy/README.md](deploy/README.md) — 무료 선택지, Docker 구성, 확인용 스모크 테스트

## 구조

```
apps/
  web/          React + Vite + Tailwind  (편집기 화면)
  api/          Express + Prisma         (인증, 프로젝트, 업로드, 렌더 요청)
  worker/       렌더링 Worker              (PostgreSQL 대기열 → Canvas 프레임 + FFmpeg → MP4)
packages/
  shared/       ProjectDoc 스키마(zod), API 타입
  editor-core/  곡 시작 시각·전체 길이·타임스탬프 계산
  render-core/  drawFrame() — 브라우저 미리보기와 서버 렌더가 같이 쓰는 프레임 그리기
  storage/      파일 저장소 (API·Worker 공용, 지금은 로컬 디스크)
prisma/         DB 스키마, 시드
spikes/
  ffmpeg-render/  렌더링 파이프라인 실험 (1시간 영상 약 3.5분, 길이 오차 0)
```

핵심 원칙: **화면은 `render-core`의 Canvas 코드가 그리고, FFmpeg는 완성된 프레임과 오디오를 합치기만 한다.** 그래서 미리보기와 결과 MP4가 같은 코드에서 나온다.

## 시작하기

요구 사항: Node.js 22+, PostgreSQL 16+ (로컬 설치 또는 `docker compose up -d postgres`)

```bash
npm install
cp .env.example .env          # DATABASE_URL 의 비밀번호를 내 PostgreSQL 에 맞게 수정

npm run db:migrate            # DB 만들기 + 테이블 생성 (처음 한 번)
npm run db:seed               # 데모 사용자·프로젝트

npm run dev                   # API :4000 + 웹 http://localhost:5173 + 렌더링 Worker
```

http://localhost:5173 에서 회원가입 후 대시보드를 쓸 수 있다. 개발 점검 화면(API·DB 상태, `drawFrame()` 미리보기)은 `/dev`.

## 인증

- 서버 세션 + `HttpOnly; SameSite=Lax` 쿠키 (`op_session`, 30일, 15일 이하 남으면 자동 연장). 프로덕션에서는 `Secure`.
- DB 에는 세션 토큰의 SHA-256 해시만 저장. 비밀번호는 argon2id.
- 데이터를 바꾸는 요청은 다른 사이트 `Origin` 이면 403 (CSRF 방어). 로그인·가입은 IP 당 15분 20회 제한.
- 다른 사용자의 프로젝트는 403 이 아니라 404 (존재 여부를 노출하지 않음).

| Method | Endpoint | 설명 |
| --- | --- | --- |
| POST | `/api/auth/register` | 가입 + 로그인 |
| POST | `/api/auth/login` | 로그인 |
| POST | `/api/auth/logout` | 로그아웃 |
| GET | `/api/auth/me` | 현재 사용자 |
| GET | `/api/projects` | 내 프로젝트 목록 |
| POST | `/api/projects` | 프로젝트 생성 |
| GET | `/api/projects/:id` | 프로젝트 상세 (내 것만) |
| PATCH | `/api/projects/:id` | 제목·설정 저장. `expectedRevision` 이 서버 값과 다르면 409 + 최신 상태 |
| DELETE | `/api/projects/:id` | 삭제 (원본 음원은 남음) |
| POST | `/api/projects/:id/duplicate` | 복제 (설정·곡 순서 포함) |

## 음악

업로드는 S3 presigned URL 과 같은 3단계라서, 배포 때 저장소만 S3 로 바꾸면 프론트엔드는 그대로다.

1. `POST /api/tracks/upload-url` — 형식(MP3·WAV)·크기(100MB) 확인 후 15분짜리 업로드 주소 발급
2. 브라우저가 그 주소로 파일을 `PUT` (로컬에서는 HMAC 서명 토큰이 붙은 `/api/storage/upload/:token`, 파일은 `.storage/`)
3. `POST /api/tracks/complete` — 서버가 파일 내용을 직접 읽어 실제 형식·길이·태그 확인. 가짜 파일은 지운다

| Method | Endpoint | 설명 |
| --- | --- | --- |
| GET | `/api/tracks` | 내 음악 |
| GET | `/api/tracks/:id/stream` | 재생 (Range 지원) |
| DELETE | `/api/tracks/:id` | 삭제 (프로젝트에서 쓰는 중이면 409) |
| POST | `/api/projects/:id/tracks` | 곡 추가 (끝에 붙임, 최대 50곡) |
| PATCH | `/api/projects/:id/tracks/reorder` | 순서 변경 (전체 순서, 목록이 바뀌었으면 409) |
| PATCH | `/api/projects/:id/tracks/:ptId` | 표시 제목·아티스트, 구간, 볼륨, 곡 뒤 무음 |
| DELETE | `/api/projects/:id/tracks/:ptId` | 프로젝트에서 빼기 (원본은 내 음악에 남음) |

곡 편집은 `updatedAt` 만 바꾸고 `revision` 은 그대로라서, 곡을 추가·정렬해도 디자인 자동 저장과 충돌하지 않는다.

## 배경 이미지

음악과 같은 3단계 업로드 (`/api/assets/upload-url` → PUT → `/api/assets/complete`). JPG·PNG·WebP, 20MB, 가로·세로 16~8000px.

완료 단계에서 서버가 이미지를 열어 **다시 저장**한다:

- 휴대폰 사진의 회전 정보(EXIF orientation)를 픽셀에 반영 → 브라우저 미리보기와 서버 렌더가 같은 방향
- 촬영 위치(GPS) 등 메타데이터 제거
- 실제로 열리는 이미지인지 확인 (확장자·Content-Type 은 믿지 않음)

설정 저장 때 배경 이미지가 **내 것인지** 확인한다 (남의 이미지 id 로 그 사람 사진을 영상에 넣지 못하게). 배경으로 쓰는 중이거나 렌더가 쓰는 중인 이미지는 지울 수 없다.

| Method | Endpoint | 설명 |
| --- | --- | --- |
| GET | `/api/assets` | 내 이미지 |
| GET | `/api/assets/:id/file` | 이미지 파일 |
| DELETE | `/api/assets/:id` | 삭제 (사용 중이면 409) |

**링크로 가져오기** (`POST /api/tracks/import-url`, `modules/tracks/url-import.ts`): 서버가 MP3·WAV 파일 링크에서 받아 업로드와 같은 검사(실제 내용으로 형식·길이)를 거쳐 등록한다. 구글 드라이브·드롭박스 공유 링크는 바로 받는 주소로 바꾼다. 유튜브·음원 서비스 링크는 거절(이용약관·저작권). 내부망 접근 차단(SSRF): http/https·기본 포트만, 호스트를 직접 풀어 공인 IP 만 허용하고 그 IP 로 연결, 리다이렉트마다 다시 검사, 100MB·2분 제한, HTML 거절, 사용자당 동시에 1개

**음원 사용 권리·출처** (`tracks.rights` / `source_url` / `credit`, `modules/tracks/link-info.ts`): 곡마다 사용 권리(확인 안 함 / 권리 보유 / 라이선스 / CC0 / CC BY / CC BY-SA / CC BY-NC), 원곡 링크, 출처 표시 문구를 기록한다. 법적 판단이 아니라 실수를 줄이는 기록. MP4 화면은 권리 미확인·비상업(NC) 곡을 경고하고(막지는 않음), 출처 표시가 필요한 곡의 유튜브 설명란 문구를 만든다 (`creditsText`). `POST /api/tracks/lookup-link` 는 유튜브·스포티파이 링크에서 공개 oEmbed 로 **제목·채널만** 읽는다 (고정된 oEmbed 주소에만 요청, API 키 불필요). 음원·영상은 받지 않는다 — 두 서비스 모두 약관상 추출·영상 동기화를 금지한다
**업로드 권리 동의** (`users.upload_consent_version` / `upload_consent_at`, `POST /api/auth/upload-consent`): 음원·이미지·영상을 처음 올리기 전에 한 번 동의를 받는다 (`UPLOAD_CONSENT_ITEMS`). 동의 전에는 서버가 업로드 주소 발급(`/api/tracks/upload-url`, `/api/assets/upload-url`)과 링크 가져오기를 403 `UPLOAD_CONSENT_REQUIRED` 로 막는다. 문구를 바꾸면 `UPLOAD_CONSENT_VERSION` 을 올려 다시 받는다
**계정 설정** (`/settings`, `PATCH /api/auth/me`, `POST /api/auth/password`, `DELETE /api/auth/me`): 이름 바꾸기, 화면 테마(라이트 기본·다크·기기 설정, 브라우저에 저장), 비밀번호 바꾸기(지금 비밀번호 확인, 다른 기기 세션 종료), 저장 공간, 탈퇴(비밀번호 + 확인 문구 "탈퇴" → `deleteAccount`: 진행 중 렌더 취소, 프로젝트·음원·이미지·영상·렌더 결과와 저장소 파일 모두 삭제). 직접 로그아웃·탈퇴하면 로그인 화면이 아니라 첫 화면(서비스 소개)으로 간다
**이메일 인증·비밀번호 찾기** (`/verify-email`, `/forgot-password`, `/reset-password`, `modules/auth/tokens.ts`, `lib/mail.ts`): 가입하면 인증 메일(24시간), 비밀번호 찾기는 재설정 메일(1시간, 가입 여부는 알려 주지 않음). 링크 토큰은 주소의 `#` 뒤에 두고(서버 로그·Referer 에 남지 않게) DB 에는 SHA-256 해시만, 한 번만 쓸 수 있고 새로 보내면 이전 것은 무효. 같은 사람에게 1분에 한 번. 재설정하면 모든 기기 로그아웃. 메일은 `SMTP_URL`(어느 업체든)로 보내고, 없으면 개발용으로 로그와 `.storage/dev-mail/`에 남긴다(운영에서는 실패 처리). 확인: `npx tsx tools/mobile-check/check-email.ts`
**간편 로그인** (`/api/auth/oauth`, `modules/auth/oauth.ts`·`oauth.routes.ts`, `oauth_accounts`): 구글·카카오·네이버 (OAuth 2.0 Authorization Code, 구글은 PKCE). `state` 는 서버 키로 서명한 쿠키(10분)에, 돌아갈 화면은 사이트 안 주소만. 처음 온 사람은 `/signup/social` 에서 필수 동의(+ 이메일이 없으면 입력, 인증 메일) 후 가입. 같은 이메일의 기존 계정과는 자동으로 합치지 않고 "로그인 후 설정에서 연결"로 안내. 간편 로그인만 쓰는 계정은 비밀번호가 없다(설정에서 만들기, 탈퇴는 확인 문구). 마지막 로그인 방법은 해제할 수 없다. 키(`GOOGLE_CLIENT_ID` 등)가 없는 서비스는 버튼이 안 보인다. 개발·테스트에는 가짜 제공자 `dev`(운영에서는 꺼짐). 확인: `npx tsx tools/mobile-check/check-oauth.ts`
**이용약관·개인정보 처리방침** (`/terms`, `/privacy`, 본문은 `apps/web/src/features/legal/legal-text.tsx`): 가입할 때 필수 동의 3가지(약관, 개인정보 수집·이용, 만 14세 이상)를 받고 `users.terms_version`(= `LEGAL_VERSION`, 시행일)·`terms_agreed_at` 을 기록한다. 처리방침은 이 앱이 실제로 수집·저장하는 것만 적는다 — 수집 항목·저장 방식이 바뀌면 함께 고치고 `LEGAL_VERSION` 을 올린다. **공개 전에** `OPERATOR`(운영자·보호책임자·연락처)를 채우고, 서버 위탁 업체를 적고, 문구는 전문가 검토를 받는다

**곡별 배경**: 곡 설정 탭의 "이 곡만 다른 배경"으로 곡마다 배경(이미지·위치·확대·어둡게)을 따로 둔다 (`project_tracks.background`, 없으면 프로젝트 배경). 미리보기는 재생 중이거나 고른 곡의 배경을, 렌더러는 각 곡 화면에 그 곡의 배경을 그린다. 곡 배경으로 쓰는 이미지도 휴지통 규칙에서 "사용 중"이다.

**가사 영상** (`settings.kind = 'lyrics'`, 만든 뒤 바꿀 수 없음): 한 곡 + 가사. 대시보드의 "새 가사 영상"으로 만든다.
- 데이터: `settings.lyricsLayer.lines` = `{ time, text }[]` (최대 500줄). `time` 은 **원곡 기준 초**(.lrc 와 같은 기준)라 구간을 잘라도 가사가 어긋나지 않는다. `null` = 아직 싱크 안 맞춤, 빈 `text` = 간주(화면 비우기)
- 화면: 앨범아트(`albumArtLayer`, 사각/둥근 사각/원, 이미지를 따로 고르지 않으면 배경 이미지), 지금 줄 + 앞뒤 0~3줄(흐리게), 곡 제목·아티스트(`titleLayer` 재사용). 배경 흐리게(`background.blur`, 0~60px)는 브라우저·서버 모두 canvas `filter: blur()` 로 그린다
- 편집: 가사 붙여넣기, 텍스트로 고치기(글자가 같은 줄은 맞춘 시간 유지 — LCS), .lrc 불러오기(여러 시각·`[offset]`·`[ti]`/`[ar]`)·저장, 줄별 시간 직접 입력, 전체 ±0.1초, 되돌리기/다시 하기(Ctrl+Z / Ctrl+Shift+Z, 100단계)
- 싱크 맞추기: 재생하며 Space/큰 버튼 = 다음 줄 시각 기록. 위 칸은 "지금 화면"(미리보기와 같은 계산), 아래 칸은 "다음에 누를 줄". Backspace = 한 줄 전 (그 줄 시간을 지우고 다시), ↓ = 건너뛰기, Esc = 끝내기, 0.5x/0.75x 재생
- 줄 고치기(줄 오른쪽 ⋯): 지금 위치로, 들어 보기, 여기부터 다시 맞추기, ±0.1/±0.5초, 시간 지우기, 여기부터 모두 지우기, 위/아래 줄 추가. 멈춘 상태에서 열면 미리보기가 그 줄로 이동
- 줄 순서: 손잡이를 끌어서(키보드: Space → ↑↓ → Space) 바꾼다. **글자만 옮겨지고 시간은 자리에 남는다** (탭한 순간은 "노래에서 n번째로 부른 때"라서)
- 렌더: `frameSegments()` (editor-core) 가 가사 줄이 바뀌는 시각마다 구간을 나누고, 구간마다 PNG 한 장 → 플레이리스트와 같은 concat 파이프라인. 미리보기도 같은 계산(`frameCurrentAt`)
- 가사는 사용자가 직접 넣은 것만 쓴다 (자동으로 가져오지 않음)
- 원문·발음·번역: 줄마다 `pronunciation`·`translation` (원문 아래, `subScale` 배 크기, 발음은 `pronunciationColor`). .lrc 에서는 같은 시각의 2줄 = 원문·번역, 3줄 = 원문·발음·번역. 가사 뒤 반투명 판 `panel` (none / current / all)
- 발음 자동 채우기: `POST /api/lyrics/pronounce` (언어 자동 판별: 가사에 가나가 있으면 일본어, 한자만 있으면 중국어. `lang` 으로 고를 수도 있음) — 중국어는 pinyin-pro 로 병음(다음자는 낱말 단위)을 얻어 국립국어원 외래어 표기법대로 한글로 바꾸고 글자마다 띄어 쓴다 (예: 月亮代表我的心 → 웨 량 다이 뱌오 워 더 신, `pronounce-zh.ts`). 일본어는 kuromoji(형태소 분석)로 읽고 가타카나→한글로 바꾼다 (예: 真面目に見つめた → 마지메니 미츠메타). 비어 있는 발음 칸만 채우고 Ctrl+Z 로 되돌릴 수 있다. 한자 읽기는 문맥에 따라 틀릴 수 있고 장음은 생략한다

**화면·움직임 기능**
- 배치 프리셋 (`shared/layout-presets.ts`): 종류·방향별 4·3종. 위치·크기·정렬만 바꾸고 되돌리기 가능
- 세로 9:16 (1080x1920, 720x1280): 기준 화면이 가로 1920x1080 / 세로 1080x1920 (`baseFrame()`). 방향을 바꾸면 그 방향의 첫 프리셋 적용
- 움직이는 화면: `editor-core/frames.ts` 의 `frameStateAt()`(미리보기) / `renderPlan()`(렌더러)이 같은 규칙. 정지 화면은 PNG 한 장, 전환 구간만 1/fps 초마다 한 장
  - 가사 줄 전환 (`lyricsLayer.transition`: none/fade/slide)
  - 곡 사이 (`songTransition`): 화면 크로스페이드(보조 캔버스에 전 곡 화면을 그려 겹침), 소리 afade out/in (곡을 겹치지 않아 타임스탬프 그대로)
- 진행 막대·시간 (`progressLayer`): 막대 바탕·전체 시간은 PNG, 차오르는 막대·지난 시간은 FFmpeg (막대 칸을 잘라 색 띠를 시간에 맞춰 밀어 넣는 overlay + 같은 TTF 의 drawtext)
- 오디오 비주얼라이저 (`visualizerLayer`): MP4 는 완성된 오디오를 입력으로 showfreqs(로그 막대)/showwaves(파형), 미리보기는 Web Audio AnalyserNode. 비주얼라이저를 켜면 오디오 → 영상 순서로 만든다
- 렌더 속도: 그림은 고화질 JPEG 로 4장씩 동시에 인코딩, 가사 영상은 바뀌지 않는 층(흐린 배경·앨범아트·제목)을 한 번만 그리고(`drawFrame` 의 `part`), 곡 사이 크로스페이드는 그려 둔 두 곡 화면을 섞기만 한다. 측정: 2분49초 가사 영상 128초 → 12초, 1시간 플레이리스트 2.3분 (진행 막대 켜면 3.7분)
- 움직이는 필터가 있으면 30fps 단색 바탕을 주 입력으로 그림을 겹친다 (전부 YUV 4:2:0 으로 처리 — RGB 보다 3배 빠름. concat 입력은 그림이 바뀔 때만 프레임이 있어 필터의 t 가 멈추고, fps 필터는 긴 정지 화면에서 메모리가 터지므로)
- 배경 영상 (`background.videoAssetId`, 프로젝트·곡별): 올린 영상(MP4·MOV·WebM, 2분·200MB)은 API 가 H.264 MP4(소리·메타데이터 없음, 최대 1920, 30fps)와 첫 화면 그림(`<key>.poster.jpg`)으로 다시 만든다. 렌더러는 같은 설정의 곡들을 한 구간으로 묶어 영상을 반복(`-stream_loop`)·맞추기·흐리게(gblur) 해 바탕으로 깔고, 그림은 배경 자리를 투명하게 둔 PNG 로 위에 겹친다. 미리보기는 캔버스 아래 `<video>`, 썸네일은 첫 화면 그림
- 가사 영상 구간별 배경 (`lyricsLayer.lines[].background`): 가사 줄에 "이 줄부터 배경"을 두면 그 줄부터 다음 바꾼 줄 전까지 그 배경(색·이미지·영상)을 쓴다 (`effectiveBackground`·`lyricsBackgroundLine`, 시간이 없는 줄은 건너뜀). 줄에 붙어 있어 줄 순서를 바꾸면 함께 움직인다. 렌더러는 구간마다 정적 층을 따로 그려 두고, 배경 영상은 구간 시작에서 처음부터 반복한다
- 타임라인 (`Timeline.tsx`, 계산은 `editor-core/edit-timeline.ts`): 미리보기 아래 시간축. 눈금·재생 위치(누르거나 끌어서 이동)·확대/축소. 가사 영상은 파형(곡 최대 음량 기준), 가사 블록(끌어서 줄 시간 조정 — 앞뒤 줄 사이로 제한, 한 번 끌기 = 되돌리기 한 번, 화살표 키로 ±0.05초), 배경 구간(누르면 구간 배경 편집, 재생 위치부터 배경 바꾸기). 플레이리스트는 곡 블록과 곡별 배경 구간
- 내 디자인 템플릿 (`design_templates`, `/api/templates`): 디자인만 저장(가사·제목 글자 제외), 적용해도 프로젝트 내용은 그대로. 지운 이미지는 목록에서 단색으로

배경 설정: 화면 채우기/전체 보이기, 확대(1~3배), 가로·세로 위치, 여백 색, 어둡게. 글자 그림자는 제목·트랙리스트 각각 켜고 끈다. 새 칸은 기본값이 있어 예전 프로젝트도 그대로 열리고 모양이 바뀌지 않는다.

## 휴지통 · 저장 용량

- 프로젝트·음원·이미지를 지우면 **휴지통**으로 간다 (`deleted_at`). 30일 동안 복원할 수 있고, 지나면 Worker 가 한 시간마다 확인해 영구 삭제한다.
- 살아 있는 프로젝트는 살아 있는 음원·이미지만 쓴다: 쓰는 중인 음원·이미지는 휴지통에 넣을 수 없고, 프로젝트를 복원하면 그 프로젝트가 쓰던 음원·배경 이미지도 함께 돌아온다.
- 파일은 **영구 삭제할 때만** 지운다. 어떤 프로젝트(휴지통 포함)나 진행 중인 렌더가 쓰는 파일은 영구 삭제하지 않는다. 휴지통에 넣은 프로젝트의 렌더는 취소된다.
- **저장 용량**(기본 5GB, `users.storage_quota_bytes` 로 사용자별 변경)은 음원·이미지·렌더 결과를 합친 것이고 휴지통도 포함한다. 넘치면 새 업로드만 막는다 (413, 업로드 주소 발급 때와 등록 때 두 번 확인).
- 로직은 `packages/trash` 에 있고 API 와 Worker 가 함께 쓴다.

| Method | Endpoint | 설명 |
| --- | --- | --- |
| GET | `/api/trash` | 휴지통 목록 (자동 삭제 예정 시각 포함) |
| POST | `/api/trash/:kind/:id/restore` | 복원 (`kind` = projects · tracks · assets) |
| DELETE | `/api/trash/:kind/:id` | 영구 삭제 (쓰는 중이면 409) |
| DELETE | `/api/trash` | 휴지통 비우기 (지금 지울 수 없는 것은 건너뛰고 개수를 알려 줌) |
| GET | `/api/usage` | 저장 공간 (사용량 · 그중 휴지통 · 한도) |

## 편집기 배치 · 글꼴

- **직접 배치**: 미리보기 위에서 제목·트랙리스트를 끌어 옮기고, 트랙리스트 오른쪽 끝을 끌어 너비를 바꾼다. 화면 가운데·5% 여백에 맞춤선이 붙는다 (Alt 를 누르면 자유롭게). 손잡이에 포커스한 뒤 화살표 키(Shift 와 함께 크게)로도 옮긴다.
- **제목**: 정렬(왼쪽·가운데·오른쪽 — `position` 이 그 기준점), 부제 크기.
- **트랙리스트**: 기본 배치(왼쪽·오른쪽·아래) 또는 직접 배치(`box`), 열 개수(자동·1~3), 줄 간격, 정렬.
- **글꼴 12종** (`packages/shared/src/fonts.ts`): 모두 Google Fonts 의 OFL 글꼴. 브라우저는 Google Fonts, 렌더 서버는 같은 TTF(`@expo-google-fonts/*`). 굵은 파일이 없는 글꼴은 "굵게"도 보통 굵기로 그린다 — 브라우저의 가짜 굵게와 서버 결과가 달라지지 않게.
- 브라우저는 쓰는 글꼴만, **실제로 그릴 글자가 든 글자 묶음**까지 받은 뒤 그린다. (Google Fonts 는 한글을 글자 묶음으로 쪼개 두어서, 견본 글자만 받으면 나머지 글자가 기본 글꼴로 그려진다.)
- 넓은 화면에서는 편집기가 창 높이에 맞고 양쪽 패널만 스크롤한다. 미리보기 묶음(미리보기·안내·재생 막대)은 남은 공간의 가로·세로 중 작은 쪽에 맞춘다.

## 렌더링

| Method | Endpoint | 설명 |
| --- | --- | --- |
| POST | `/api/renders` | 렌더 요청. 그 순간의 프로젝트를 스냅샷으로 저장. 같은 프로젝트가 진행 중이면 409 + 그 작업 |
| GET | `/api/renders/:id` | 상태(QUEUED → PREPARING → PROCESSING → UPLOADING → COMPLETED / FAILED / CANCELLED)·진행률 |
| POST | `/api/renders/:id/cancel` | 취소. 대기 중이면 바로, 처리 중이면 Worker 가 FFmpeg 를 멈춘다 |
| GET | `/api/renders/:id/download` | 완성 MP4 (`프로젝트 이름.mp4`) |
| GET | `/api/projects/:id/renders` | 프로젝트의 최근 렌더 10개 |

**대기열은 Redis 가 아니라 PostgreSQL**(`render_jobs`)이다. Worker 는 `FOR UPDATE SKIP LOCKED` 로 작업을 하나씩 가져가므로 여러 대를 띄워도 된다. 처리 중에는 5초마다 heartbeat 를 남기고, 60초 동안 없으면 다른 Worker 가 다시 대기열로 돌린다 (최대 3번 시도 후 FAILED).

**파이프라인** (`apps/worker/src/render/pipeline.ts`)

1. 곡마다 `drawFrame()` 으로 PNG 한 장 (Noto Sans/Serif KR 고정 굵기 TTF — 가변 폰트는 굵기가 틀리게 나와서 쓰지 않음)
2. 오디오(곡별 구간·볼륨·무음, 계산한 길이에 정확히 맞춤)와 영상(x264 stillimage)을 **동시에** 인코딩
3. `-c copy` 로 합치고 `+faststart`

측정값 (Ryzen 5 7600): 1분 영상 2.7초. 1시간 영상은 실험(spikes, 오디오·영상 순차 인코딩)에서 약 3.5분이었고, 동시 인코딩을 적용한 뒤 1시간 분량은 아직 다시 재지 않았다.

## 편집기 저장 방식

- 편집이 멈추고 0.8초 뒤 자동 저장. 저장 중에 또 고치면 끝난 뒤 다시 저장한다.
- 편집기를 떠나거나 탭을 닫으면 남은 변경을 `keepalive` 요청으로 보낸다. 저장 전이면 브라우저가 닫기 전에 확인을 묻는다.
- 다른 탭·기기에서 먼저 저장했으면 덮어쓰지 않고 "최신 내용 불러오기 / 내 변경으로 덮어쓰기"를 고르게 한다.

## 핸드폰에서 확인하기 (개발 중)

PC 와 핸드폰이 같은 Wi-Fi 에 연결돼 있으면 개발 서버를 핸드폰에서 열 수 있다.

1. PC 에서 `ipconfig` 를 실행해 "IPv4 주소"(예: `192.168.0.12`)를 확인한다.
2. 핸드폰 브라우저에서 `http://<IPv4 주소>:5173` 을 연다.
3. Windows 방화벽이 Node.js 허용 여부를 물으면 **개인 네트워크**에서만 허용한다.

개발 모드(`npm run dev`)에서만 동작한다. 운영(`NODE_ENV=production`)에서는 `WEB_ORIGIN` 과 같은 출처만 허용한다. 아이폰 Safari 의 미리보기는 캔버스 filter 를 지원하지 않아 흐림 배경이 보이지 않을 수 있지만, 만들어진 MP4 는 정상이다.

## 모바일 화면 검사 (Playwright)

iPhone 13(WebKit)과 Pixel 7(Chromium)을 에뮬레이션해 주요 화면의 가로 넘침, 콘솔 오류, 40px 미만 터치 대상, 편집기 미리보기 유무를 점검하고, 가사 싱크의 "지금!" 버튼이 실제 터치로 동작하는지 확인한다.

1. 개발 서버(`npm run dev`)를 먼저 띄운다 (웹 5173, API 4000).
2. 처음 한 번만 브라우저를 받는다: `npx playwright install webkit chromium`
3. `npm run check:mobile`

임시 사용자와 `[확인용]` 프로젝트·곡을 API 로 만들었다가 끝에 휴지통까지 비워 지운다. 스크린샷은 `tools/mobile-check/out/` (git 제외)에 저장된다. 다른 주소를 검사하려면 `CHECK_BASE_URL` 을 지정한다.

## 테스트

`npm test` 는 단위 테스트와 API 통합 테스트를 실행한다. API 테스트는 `DATABASE_URL` 의 DB 이름에 `_test` 를 붙인 별도 DB(`outpaly_test`)를 쓰며, 실행 전에 그 DB 를 비운다. 이름이 `_test` 로 끝나지 않으면 실행을 거부한다.

> npm 12+ 는 설치 스크립트를 기본으로 막는다. 이 저장소는 꼭 필요한 패키지(prisma, @prisma/engines, @prisma/client, esbuild)만 `package.json` 의 `allowScripts` 에 허용해 두었다.

## 명령어

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | API + 웹 개발 서버 |
| `npm run typecheck` | 모든 워크스페이스 타입 검사 |
| `npm test` | 단위 테스트 (vitest) |
| `npm run check:mobile` | 모바일 화면 검사 (Playwright, 서버 필요) |
| `npm run build:web` | 웹 프로덕션 빌드 |
| `npm run db:migrate` | Prisma 마이그레이션 생성·적용 |
| `npm run db:studio` | DB 데이터 보기 |

## 로드맵

1. **기본 환경** — 모노레포, React, Express, PostgreSQL ✓
2. **회원 시스템** — 가입, 로그인, 세션 쿠키 ✓
3. **프로젝트 관리** — 생성, 저장, 불러오기, 복제, 삭제, 디자인 편집기 ✓
4. **음악 관리** — 업로드, 정렬, 구간 자르기, 미리듣기 ✓
5. **편집기** — 배경 이미지(위치·확대), 기본 배경, 글자 그림자 ✓ · 화면 비율(9:16, 1:1)은 배치를 따로 설계한 뒤
6. **렌더링** — PostgreSQL 대기열 + FFmpeg Worker, MP4 다운로드 ✓
7. AWS 배포 — EC2, RDS, S3
