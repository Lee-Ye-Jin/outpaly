import { useAuth } from '../auth/AuthContext.tsx';
import { HomePage } from './HomePage.tsx';
import { LandingPage } from './LandingPage.tsx';

/** "/" 는 로그인 여부에 따라 홈 또는 소개 페이지 */
export function HomeRoute() {
  const { state } = useAuth();
  if (state.status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status" aria-live="polite">
        <span className="size-6 animate-spin rounded-full border-2 border-line-strong border-t-accent" aria-hidden />
        <span className="sr-only">불러오는 중</span>
      </div>
    );
  }
  return state.status === 'authenticated' ? <HomePage /> : <LandingPage />;
}
