import { useState } from 'react';
import { useNavigate } from 'react-router';
import { DEFAULT_PROJECT_TITLE, type ProjectKind } from '@outpaly/shared';
import { ApiRequestError, projectsApi } from '../../services/api.ts';

/** 새 프로젝트를 만들고 편집기로 보낸다. 대시보드와 홈이 같이 쓴다 */
export function useCreateProject() {
  const navigate = useNavigate();
  const [creating, setCreating] = useState<ProjectKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(kind: ProjectKind) {
    setCreating(kind);
    setError(null);
    try {
      const { project } = await projectsApi.create({ title: DEFAULT_PROJECT_TITLE[kind], kind });
      navigate(`/projects/${project.id}`);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : '프로젝트를 만들지 못했어요.');
      setCreating(null);
    }
  }
  return { creating, error, create };
}
