// 편집기 상단용: 이 프로젝트의 가장 최근 MP4 제작 상태를 보여 주고, 편집 중에 끝나면 알려 준다
import { useCallback, useEffect, useRef, useState } from 'react';
import { isActiveRender, type RenderJobDto } from '@outpaly/shared';
import { rendersApi } from '../../services/renders-api.ts';

const ACTIVE_POLL_MS = 2000;
// 진행 중인 게 없을 때도 가끔 확인: 다른 탭의 MP4 화면에서 시작한 제작을 알아채려고 (가벼운 목록 요청 하나)
const IDLE_POLL_MS = 15000;

export interface ProjectRender {
  /** 가장 최근 렌더 (없으면 null) */
  render: RenderJobDto | null;
  /** 이 편집기가 열려 있는 동안 끝난 렌더 (처음부터 끝나 있던 것은 알리지 않는다) */
  notice: RenderJobDto | null;
  dismissNotice: () => void;
}

export function useProjectRender(projectId: string): ProjectRender {
  const [render, setRender] = useState<RenderJobDto | null>(null);
  const [notice, setNotice] = useState<RenderJobDto | null>(null);
  // 편집기가 열려 있는 동안 진행 중인 것을 본 렌더 id: 이것이 끝났을 때만 알린다
  const seenActive = useRef(new Set<string>());
  // 이미 알린 렌더 id: 15초마다 다시 확인해도 같은 알림이 되살아나지 않게 한다
  const notified = useRef(new Set<string>());

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    seenActive.current.clear();
    notified.current.clear();
    const mountedAt = Date.now();
    setRender(null);
    setNotice(null);

    const tick = async () => {
      let next = IDLE_POLL_MS;
      try {
        const latest = (await rendersApi.listForProject(projectId, ctrl.signal)).renders[0] ?? null;
        if (ctrl.signal.aborted) return;
        setRender(latest);
        if (latest) {
          if (isActiveRender(latest.status)) {
            seenActive.current.add(latest.id);
            next = ACTIVE_POLL_MS;
          } else if (latest.status === 'COMPLETED' || latest.status === 'FAILED') {
            // 짧은 영상은 15초 확인 사이에 시작하고 끝날 수 있어 진행 중인 모습을 못 본다:
            // 편집기를 연 뒤에 끝난 렌더(끝난 시각이 열린 시각보다 늦음)도 알린다
            const wasActive = seenActive.current.delete(latest.id);
            const finishedMs = Date.parse(latest.finishedAt ?? latest.createdAt);
            if (wasActive || (!notified.current.has(latest.id) && finishedMs > mountedAt)) {
              notified.current.add(latest.id);
              setNotice(latest);
            }
          }
        }
      } catch {
        if (ctrl.signal.aborted) return; // 잠깐 끊겨도 다음 확인에서 이어진다
      }
      timer = setTimeout(() => void tick(), next);
    };
    void tick();

    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [projectId]);

  const dismissNotice = useCallback(() => setNotice(null), []);
  return { render, notice, dismissNotice };
}
