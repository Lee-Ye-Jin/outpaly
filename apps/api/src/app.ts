import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.ts';
import { healthRouter } from './modules/health/health.routes.ts';
import { authRouter } from './modules/auth/auth.routes.ts';
import { projectsRouter } from './modules/projects/projects.routes.ts';
import { tracksRouter } from './modules/tracks/tracks.routes.ts';
import { storageRouter } from './modules/storage/storage.routes.ts';
import { rendersRouter } from './modules/renders/renders.routes.ts';
import { assetsRouter } from './modules/assets/assets.routes.ts';
import { trashRouter, usageHandler } from './modules/trash/trash.routes.ts';
import { templatesRouter } from './modules/templates/templates.routes.ts';
import { lyricsRouter } from './modules/lyrics/lyrics.routes.ts';
import { libraryRouter } from './modules/library/library.routes.ts';
import { requireAuth } from './middleware/auth.ts';
import { loadSession } from './middleware/auth.ts';
import { checkOrigin, isAllowedOrigin } from './middleware/origin.ts';
import { errorHandler, notFound } from './middleware/error.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // 배포 시 로드밸런서/CloudFront 뒤에 있으면 실제 IP 로 rate limit 하도록 설정
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);

  app.use(cors({ origin: (origin, cb) => cb(null, !origin || isAllowedOrigin(origin)), credentials: true }));
  app.use(express.json({ limit: '1mb' })); // application/json 만 파싱. 업로드(audio/*) 본문은 그대로 스트림으로 둔다
  app.use(cookieParser());
  app.use('/api', checkOrigin, loadSession);

  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/tracks', tracksRouter);
  app.use('/api/renders', rendersRouter);
  app.use('/api/assets', assetsRouter);
  app.use('/api/trash', trashRouter);
  app.use('/api/templates', templatesRouter);
  app.use('/api/lyrics', lyricsRouter);
  app.use('/api/library', libraryRouter);
  app.get('/api/usage', requireAuth, usageHandler);
  app.use('/api/storage', storageRouter); // 로컬 저장소 업로드 (S3 로 바꾸면 쓰지 않음)

  app.use('/api', notFound);
  app.use(errorHandler);
  return app;
}
