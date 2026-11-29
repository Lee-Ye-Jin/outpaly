import { z } from 'zod';
import { ProjectKind, ProjectSettings } from './project-doc.ts';
import type { ProjectTrackDto } from './tracks.ts';
import type { RenderStatus } from './renders.ts';

const Title = z
  .string({ error: '제목을 입력해 주세요.' })
  .trim()
  .min(1, { error: '제목을 입력해 주세요.' })
  .max(120, { error: '제목은 120자 이하여야 해요.' });

export const CreateProjectInput = z.object({ title: Title, kind: ProjectKind.optional() });
export type CreateProjectInput = z.input<typeof CreateProjectInput>;

export const UpdateProjectInput = z
  .object({
    title: Title.optional(),
    /** 전체 교체. 편집기는 항상 현재 설정 전체를 보낸다 */
    settings: ProjectSettings.optional(),
    /**
     * 마지막으로 받은 revision. 서버 값과 다르면 409 (다른 탭·기기에서 먼저 저장함).
     * 생략하면 확인 없이 덮어쓴다.
     */
    expectedRevision: z.number().int().nonnegative().optional()
  })
  .refine((v) => v.title !== undefined || v.settings !== undefined, { error: '변경할 내용이 없어요.' });
export type UpdateProjectInput = z.input<typeof UpdateProjectInput>;

export interface ProjectSummary {
  id: string;
  title: string;
  trackCount: number;
  /** 구간 자르기·곡 사이 무음을 반영한 영상 길이 (초) */
  totalDuration: number;
  /** 썸네일을 그리는 데 쓴다 */
  settings: ProjectSettings;
  /** 제목·설정 저장 횟수. 충돌 감지용 */
  revision: number;
  /** 가장 최근 렌더 작업 (대시보드 배지) */
  latestRender: { id: string; status: RenderStatus; progress: number } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  tracks: ProjectTrackDto[];
}

export interface ProjectListResponse {
  projects: ProjectSummary[];
}

export interface ProjectResponse {
  project: ProjectDetail;
}

/** 409 응답: 서버의 최신 상태를 함께 준다 */
export interface ProjectConflictResponse {
  error: { code: 'CONFLICT'; message: string };
  project: ProjectDetail;
}
