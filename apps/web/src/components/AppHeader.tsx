import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../features/auth/AuthContext.tsx';
import { Logo } from './Logo.tsx';

export function AppHeader() {
  const { state, logout } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const user = state.user;

  async function onLogout() {
    setPending(true);
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-line bg-[#111115] px-4 py-2.5 sm:px-6">
      <Link to="/" className="flex min-h-11 items-center" aria-label="OutPaly 내 프로젝트">
        <Logo withTagline />
      </Link>
      <div className="flex-1" />
      {user && (
        <>
          <Link to="/music" className="flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm text-text-2 hover:bg-panel-2 hover:text-text">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
            내 음악
          </Link>
          <Link to="/trash" className="flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm text-text-2 hover:bg-panel-2 hover:text-text">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
            </svg>
            휴지통
          </Link>
          <span className="hidden max-w-[16rem] truncate text-sm text-text-2 sm:inline" title={user.email}>
            {user.displayName ?? user.email}
          </span>
          <button
            type="button"
            onClick={onLogout}
            disabled={pending}
            className="min-h-10 rounded-lg border border-line-strong px-3 text-sm hover:bg-panel-2 disabled:opacity-60"
          >
            로그아웃
          </button>
        </>
      )}
    </header>
  );
}
