# OutPaly 운영 이미지 (API · Worker 공용) + 웹 정적 파일을 담은 Caddy 이미지.
#   docker compose -f deploy/docker-compose.prod.yml up -d --build
# ARM(Oracle Ampere 등)·x86 모두 빌드된다. 네이티브 모듈(@napi-rs/canvas, @node-rs/argon2)은 플랫폼별 미리 빌드된 패키지를 쓴다.

# ---------- 앱 (API · Worker) ----------
FROM node:24-bookworm-slim AS app
# ffmpeg: 렌더링·영상 변환 (ffmpeg-static 대신 시스템 ffmpeg 를 쓴다). openssl: Prisma 엔진
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
# 설치 스크립트는 실행하지 않는다 (ffmpeg-static 다운로드 불필요). Prisma 엔진은 generate 가 이 플랫폼용으로 받는다
RUN npm ci --ignore-scripts \
  && npx prisma generate \
  && npm run build:web
ENV NODE_ENV=production \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    STORAGE_DIR=/data/storage \
    RENDER_WORK_DIR=/tmp/outpaly-render
# 업로드·렌더 결과 파일
VOLUME ["/data/storage"]
EXPOSE 4000
CMD ["npm", "start", "-w", "@outpaly/api"]

# ---------- 웹 (정적 파일 + /api 프록시 + HTTPS) ----------
FROM caddy:2 AS web
COPY --from=app /app/apps/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
