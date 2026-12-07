import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/Logo.tsx';
import { ThemeToggle } from '../../components/ThemeToggle.tsx';
import { SiteFooter } from '../../components/SiteFooter.tsx';

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      {/* 로그인·가입 화면에서도 서비스 소개(첫 화면)로 갈 수 있게 */}
      <header className="mx-auto flex w-full max-w-6xl items-center gap-2 px-4 py-3 sm:px-6">
        <Link to="/" className="flex min-h-11 items-center" aria-label="OutPaly 소개로">
          <Logo />
        </Link>
        <div className="flex-1" />
        <Link to="/" className="flex min-h-11 items-center rounded-lg px-3 text-sm text-text-2 hover:bg-panel-2 hover:text-text">
          서비스 소개
        </Link>
        <ThemeToggle />
      </header>
    <div className="flex flex-1 flex-col items-center justify-center px-4 pt-4 pb-12">
      <div className="w-full max-w-sm">
        <p className="mb-6 text-center text-sm text-text-3">Create. Mix. Play.</p>
        <main className="rounded-2xl border border-line bg-panel p-6 sm:p-8">
          <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-1 mb-6 text-sm text-text-2">{subtitle}</p>
          {children}
        </main>
      </div>
    </div>
    <SiteFooter />
    </div>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
      {message}
    </p>
  );
}

export function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="mt-2 min-h-11 rounded-lg bg-accent font-semibold text-accent-ink transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
    >
      {pending ? '잠시만요…' : children}
    </button>
  );
}
