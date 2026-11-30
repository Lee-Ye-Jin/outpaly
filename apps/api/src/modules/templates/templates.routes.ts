// 내 디자인 템플릿
//   GET    /api/templates          목록 (최근 것부터)
//   POST   /api/templates          지금 디자인을 저장 (가사 줄·제목 글자는 빼고)
//   DELETE /api/templates/:id      삭제
// 템플릿이 가리키는 배경·앨범아트 이미지가 지워졌으면 목록에서 단색(null)으로 바꿔 준다 (적용해도 저장이 막히지 않게)

import { Router } from 'express';
import type { DesignTemplate, Prisma } from '@prisma/client';
import {
  CreateTemplateInput,
  MAX_TEMPLATES_PER_USER,
  ProjectSettings,
  templateSettingsOf,
  type TemplateDto,
  type TemplateListResponse,
  type TemplateResponse
} from '@outpaly/shared';
import { prisma } from '../../lib/prisma.ts';
import { isUuid, parseBody } from '../../lib/validate.ts';
import { HttpError } from '../../middleware/error.ts';
import { currentUser, requireAuth } from '../../middleware/auth.ts';
import { findOwnedAsset } from '../assets/assets.routes.ts';

export const templatesRouter = Router();
templatesRouter.use(requireAuth);

/** DB 의 템플릿 → 응답. 설정이 깨졌으면 null (목록에서 뺀다) */
function toDto(t: DesignTemplate, liveAssets: Set<string>): TemplateDto | null {
  const r = ProjectSettings.safeParse(t.settings);
  if (!r.success) return null;
  const s = r.data;
  const live = (id: string | null) => (id && liveAssets.has(id) ? id : null);
  return {
    id: t.id,
    name: t.name,
    kind: s.kind,
    settings: {
      ...s,
      background: { ...s.background, assetId: live(s.background.assetId) },
      albumArtLayer: { ...s.albumArtLayer, assetId: live(s.albumArtLayer.assetId) }
    },
    createdAt: t.createdAt.toISOString()
  };
}

async function liveAssetIds(userId: string, templates: DesignTemplate[]) {
  const ids = new Set<string>();
  for (const t of templates) {
    const s = t.settings as { background?: { assetId?: unknown }; albumArtLayer?: { assetId?: unknown } } | null;
    for (const id of [s?.background?.assetId, s?.albumArtLayer?.assetId]) if (typeof id === 'string' && isUuid(id)) ids.add(id);
  }
  if (ids.size === 0) return new Set<string>();
  const rows = await prisma.asset.findMany({ where: { id: { in: [...ids] }, userId, deletedAt: null }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

templatesRouter.get('/', async (req, res) => {
  const user = currentUser(req);
  const rows = await prisma.designTemplate.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
  const live = await liveAssetIds(user.id, rows);
  const body: TemplateListResponse = { templates: rows.map((t) => toDto(t, live)).filter((t): t is TemplateDto => t !== null) };
  res.json(body);
});

templatesRouter.post('/', async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(CreateTemplateInput, req.body);
  const count = await prisma.designTemplate.count({ where: { userId: user.id } });
  if (count >= MAX_TEMPLATES_PER_USER) {
    throw new HttpError(400, 'TOO_MANY_TEMPLATES', `템플릿은 ${MAX_TEMPLATES_PER_USER}개까지 저장할 수 있어요. 안 쓰는 템플릿을 지워 주세요.`);
  }
  // 이미지는 내 것만 (남의 이미지 id 로 그 사람의 사진을 쓰지 못하게)
  for (const id of [input.settings.background.assetId, input.settings.albumArtLayer.assetId]) {
    if (id && !(await findOwnedAsset(user.id, id))) throw new HttpError(400, 'VALIDATION', '템플릿의 이미지를 찾을 수 없어요.', 'settings');
  }
  const settings = templateSettingsOf(input.settings);
  const created = await prisma.designTemplate.create({
    data: { userId: user.id, name: input.name, kind: settings.kind, settings: settings as unknown as Prisma.InputJsonValue }
  });
  const live = await liveAssetIds(user.id, [created]);
  const body: TemplateResponse = { template: toDto(created, live)! };
  res.status(201).json(body);
});

templatesRouter.delete('/:id', async (req, res) => {
  const user = currentUser(req);
  const id = req.params.id;
  const { count } = isUuid(id) ? await prisma.designTemplate.deleteMany({ where: { id, userId: user.id } }) : { count: 0 };
  if (count === 0) throw new HttpError(404, 'TEMPLATE_NOT_FOUND', '템플릿을 찾을 수 없어요.');
  res.status(204).end();
});
