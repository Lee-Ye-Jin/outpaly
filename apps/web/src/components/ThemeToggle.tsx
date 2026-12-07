import { THEME_LABEL, useTheme, type ThemePref } from '../theme.ts';

const ORDER: ThemePref[] = ['light', 'dark', 'system'];

/** 화면 테마 바꾸기 (라이트 → 다크 → 기기 설정 순서로 돈다) */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [pref, setPref] = useTheme();
  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]!;
  return (
    <button
      type="button"
      onClick={() => setPref(next)}
      aria-label={`화면 테마: ${THEME_LABEL[pref]} (누르면 ${THEME_LABEL[next]})`}
      title={`화면 테마: ${THEME_LABEL[pref]} · 누르면 ${THEME_LABEL[next]}`}
      className={`flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border border-line-strong text-text-2 hover:bg-panel-2 hover:text-text ${className}`}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {pref === 'light' && (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        )}
        {pref === 'dark' && <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />}
        {pref === 'system' && (
          <>
            <rect x="3" y="4" width="18" height="12" rx="2" />
            <path d="M8 20h8M12 16v4" />
          </>
        )}
      </svg>
    </button>
  );
}
