import { Link } from 'react-router';

/** 화면 맨 아래: 이용약관 · 개인정보 처리방침 */
export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-1 gap-y-1 px-4 py-4 text-sm text-text-3 sm:px-6">
        <span className="mr-3">© OutPaly</span>
        <Link to="/terms" className="flex min-h-10 items-center rounded-md px-2 hover:bg-panel-2 hover:text-text">
          이용약관
        </Link>
        <Link to="/privacy" className="flex min-h-10 items-center rounded-md px-2 font-semibold hover:bg-panel-2 hover:text-text">
          개인정보 처리방침
        </Link>
      </div>
    </footer>
  );
}
