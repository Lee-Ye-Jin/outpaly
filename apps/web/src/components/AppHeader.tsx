import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { useAuth } from '../features/auth/AuthContext.tsx';
import { Logo } from './Logo.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import { VerifyEmailNotice } from '../features/auth/VerifyEmailNotice.tsx';

// end: "/" 는 모든 주소의 앞부분이라 정확히 일치할 때만 켠다
const NAV = [
  { to: '/', label: '홈', end: true },
  { to: '/projects', label: '프로젝트', end: false },
  { to: '/music', label: '내 음악', end: false },
  { to: '/trash', label: '휴지통', end: false },
  { to: '/settings', label: '설정', end: false }
];

export function AppHeader() {
  const { state, logout } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const user = state.user;

  async function onLogout() {
    setPending(true);
    // 로그아웃하면 서비스 소개(첫 화면)로. 먼저 옮기고 로그아웃한다 (반대로 하면 '로그인 필요' 규칙이 로그인 화면으로 먼저 보낸다)
    navigate('/', { replace: true });
    await logout();
  }

  return (
    <>
    <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-bar px-4 py-2.5 sm:px-6">
      <Link to="/" className="flex min-h-11 items-center" aria-label="OutPaly 홈">
        <Logo withTagline />
      </Link>
      {user && (
        <>
          {/* 폰에서는 로고 아래 한 줄로 내려가 가로로 밀어 볼 수 있고, 넓은 화면에서는 로고 옆에 놓인다 */}
          <nav aria-label="주 메뉴" className="order-last -mx-1 flex w-full gap-1 overflow-x-auto sm:order-none sm:mx-0 sm:ml-3 sm:w-auto">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  `flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg px-3 text-sm hover:bg-panel-2 hover:text-text ${isActive ? 'bg-panel-2 font-semibold text-text' : 'text-text-2'}`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex-1" />
          <Link to="/settings" className="hidden max-w-[16rem] truncate text-sm text-text-2 hover:text-text hover:underline sm:inline" title={`${user.email} · 계정 설정`}>
            {user.displayName ?? user.email}
          </Link>
          <ThemeToggle />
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
      {!user && (
        <>
          <div className="flex-1" />
          <ThemeToggle />
        </>
      )}
    </header>
    <VerifyEmailNotice />
    </>
  );
}
