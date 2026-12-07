// 이용약관 · 개인정보 처리방침 화면 (로그인하지 않아도 볼 수 있다)
import { useEffect } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/Logo.tsx';
import { ThemeToggle } from '../../components/ThemeToggle.tsx';
import { SiteFooter } from '../../components/SiteFooter.tsx';
import { EFFECTIVE_DATE, PRIVACY, TERMS, type LegalSection } from './legal-text.tsx';

const DOCS = {
  terms: { title: '이용약관', sections: TERMS },
  privacy: { title: '개인정보 처리방침', sections: PRIVACY }
} satisfies Record<string, { title: string; sections: LegalSection[] }>;

export function LegalPage({ doc }: { doc: keyof typeof DOCS }) {
  const { title, sections } = DOCS[doc];
  useEffect(() => {
    document.title = `${title} — OutPaly`;
    return () => {
      document.title = 'OutPaly — Playlist Video Studio';
    };
  }, [title]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center gap-2 px-4 py-3 sm:px-6">
        <Link to="/" className="flex min-h-11 items-center" aria-label="OutPaly 소개로">
          <Logo />
        </Link>
        <div className="flex-1" />
        <ThemeToggle />
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 pb-14 sm:px-6">
        <h1 className="font-display text-3xl font-bold">{title}</h1>
        <p className="mt-2 text-sm text-text-2">시행일 {EFFECTIVE_DATE}</p>
        <nav aria-label="문서" className="mt-4 flex gap-2 text-sm">
          <Link to="/terms" aria-current={doc === 'terms' ? 'page' : undefined} className="rounded-lg px-3 py-2 hover:bg-panel-2 aria-[current=page]:bg-panel-2 aria-[current=page]:font-semibold">
            이용약관
          </Link>
          <Link to="/privacy" aria-current={doc === 'privacy' ? 'page' : undefined} className="rounded-lg px-3 py-2 hover:bg-panel-2 aria-[current=page]:bg-panel-2 aria-[current=page]:font-semibold">
            개인정보 처리방침
          </Link>
        </nav>
        <div className="legal mt-8 flex flex-col gap-8">
          {sections.map((s) => (
            <section key={s.title} className="flex flex-col gap-3">
              <h2 className="text-lg font-semibold">{s.title}</h2>
              <div className="flex flex-col gap-2 text-[15px] leading-relaxed text-text-2">{s.body}</div>
            </section>
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
