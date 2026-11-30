import type { CreateTemplateInput, TemplateListResponse, TemplateResponse } from '@outpaly/shared';
import { request } from './api.ts';

export const templatesApi = {
  list: (signal?: AbortSignal) => request<TemplateListResponse>('/api/templates', { signal }),
  create: (body: CreateTemplateInput) => request<TemplateResponse>('/api/templates', { method: 'POST', body }),
  remove: (id: string) => request<void>(`/api/templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
};
