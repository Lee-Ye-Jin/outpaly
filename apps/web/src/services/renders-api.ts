import type { RenderJobListResponse, RenderListResponse, RenderJobResponse } from '@outpaly/shared';
import { request } from './api.ts';

export const rendersApi = {
  create: (projectId: string) => request<RenderJobResponse>('/api/renders', { method: 'POST', body: { projectId } }),
  get: (id: string, signal?: AbortSignal) => request<RenderJobResponse>(`/api/renders/${encodeURIComponent(id)}`, { signal }),
  cancel: (id: string) => request<RenderJobResponse>(`/api/renders/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  /** 내 모든 프로젝트의 최근 렌더 (홈) */
  list: (limit = 10, signal?: AbortSignal) => request<RenderListResponse>(`/api/renders?limit=${limit}`, { signal }),
  listForProject: (projectId: string, signal?: AbortSignal) =>
    request<RenderJobListResponse>(`/api/projects/${encodeURIComponent(projectId)}/renders`, { signal })
};
