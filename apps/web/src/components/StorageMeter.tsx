import { Link } from 'react-router';
import { formatBytes, type StorageUsage } from '@outpaly/shared';

/** 저장 용량 막대. 휴지통에 든 만큼은 따로 색칠한다 */
export function StorageMeter({ usage, compact = false }: { usage: StorageUsage | null; compact?: boolean }) {
  if (!usage) return null;
  const pct = (b: number) => Math.min(100, (b / usage.quotaBytes) * 100);
  const live = usage.usedBytes - usage.trashBytes;
  const full = usage.usedBytes >= usage.quotaBytes * 0.9;
  return (
    <div className={`flex flex-col gap-1.5 ${compact ? 'w-56' : 'w-full max-w-sm'}`}>
      <div className="flex justify-between text-xs text-text-2">
        <span>저장 공간</span>
        <span className={`tabular-nums ${full ? 'text-warn' : ''}`}>
          {formatBytes(usage.usedBytes)} / {formatBytes(usage.quotaBytes)}
        </span>
      </div>
      <div
        role="meter"
        aria-label="저장 공간 사용량"
        aria-valuemin={0}
        aria-valuemax={usage.quotaBytes}
        aria-valuenow={usage.usedBytes}
        aria-valuetext={`${formatBytes(usage.usedBytes)} 사용, 그중 휴지통 ${formatBytes(usage.trashBytes)}`}
        className="flex h-1.5 overflow-hidden rounded bg-line"
      >
        <div className={full ? 'bg-warn' : 'bg-accent'} style={{ width: `${pct(live)}%` }} />
        <div className="bg-text-3" style={{ width: `${pct(usage.trashBytes)}%` }} />
      </div>
      {usage.trashBytes > 0 && (
        <Link to="/trash" className="self-start text-xs text-text-3 hover:text-text">
          휴지통 {formatBytes(usage.trashBytes)} 포함 · 비우기
        </Link>
      )}
    </div>
  );
}
