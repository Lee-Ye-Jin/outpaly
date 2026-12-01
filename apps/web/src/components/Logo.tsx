/** compact: 좁은 화면에서는 아이콘만 (편집기 상단처럼 자리가 좁은 곳) */
export function Logo({ withTagline = false, compact = false }: { withTagline?: boolean; compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden>
        <rect width="28" height="28" rx="7" fill="#FF7A45" />
        <path d="M11 8.5v11l9-5.5z" fill="#0D0D10" />
      </svg>
      <span className={`font-display text-lg font-bold ${compact ? 'hidden sm:inline' : ''}`}>OutPaly</span>
      {withTagline && <span className="hidden text-sm text-text-3 sm:inline">Playlist Video Studio</span>}
    </span>
  );
}
