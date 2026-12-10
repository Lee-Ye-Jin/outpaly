// 계정 설정: 내 정보(이름) · 화면 테마 · 비밀번호 · 저장 공간 · 탈퇴
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { DELETE_ACCOUNT_PHRASE, PASSWORD_MIN, type StorageUsage } from '@outpaly/shared';
import { AppHeader } from '../../components/AppHeader.tsx';
import { SiteFooter } from '../../components/SiteFooter.tsx';
import { useAuth } from '../auth/AuthContext.tsx';
import { ResendVerificationButton } from '../auth/VerifyEmailNotice.tsx';
import { ApiRequestError, authApi } from '../../services/api.ts';
import { trashApi } from '../../services/trash-api.ts';
import { THEME_LABEL, useTheme, type ThemePref } from '../../theme.ts';

const field = 'min-h-11 w-full rounded-lg border border-line-strong bg-ink px-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/30';
const primary = 'min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110 disabled:opacity-60';
const messageOf = (e: unknown, fallback: string) => (e instanceof ApiRequestError ? e.message : fallback);
const fmtBytes = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)}GB` : `${(b / 1024 ** 2).toFixed(1)}MB`);

function Section({ id, title, desc, children }: { id: string; title: string; desc?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-2xl border border-line bg-panel p-5 sm:p-6">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        {desc && <p className="text-sm text-text-2">{desc}</p>}
      </div>
      {children}
    </section>
  );
}

function Status({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <p role={ok ? 'status' : 'alert'} className={`text-sm ${ok ? 'text-ok' : 'text-warn'}`}>
      {children}
    </p>
  );
}

export function SettingsPage() {
  const { state } = useAuth();
  const user = state.user;
  if (!user) return null;
  return (
    <div className="min-h-screen">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-6 sm:px-6">
        <h1 className="font-display text-2xl font-bold">계정 설정</h1>
        <ProfileSection />
        <ThemeSection />
        <PasswordSection />
        <StorageSection />
        <DeleteSection />
      </main>
      <SiteFooter />
    </div>
  );
}

function ProfileSection() {
  const { state, setUser } = useAuth();
  const user = state.user!;
  const nameId = useId();
  const [name, setName] = useState(user.displayName ?? '');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = name.trim() !== (user.displayName ?? '');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setResult(null);
    try {
      const { user: next } = await authApi.updateProfile({ displayName: name.trim() || null });
      setUser(next);
      setName(next.displayName ?? '');
      setResult({ ok: true, text: '저장했어요.' });
    } catch (err) {
      setResult({ ok: false, text: messageOf(err, '저장하지 못했어요.') });
    } finally {
      setPending(false);
    }
  }

  return (
    <Section id="profile-title" title="내 정보">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-text-2">이메일</dt>
        <dd className="min-w-0 break-all">{user.email}</dd>
        <dt className="text-text-2">이메일 인증</dt>
        <dd className="flex flex-col gap-1">
          {user.emailVerified ? <span className="text-ok">인증함</span> : <span className="text-warn">아직 안 함</span>}
          {!user.emailVerified && <ResendVerificationButton className="self-start" />}
        </dd>
        <dt className="text-text-2">업로드 권리 동의</dt>
        <dd>{user.uploadConsent ? '동의함' : '아직 안 함 (처음 파일을 올릴 때 물어봐요)'}</dd>
      </dl>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2">
        <label htmlFor={nameId} className="text-sm font-medium">
          이름 (비우면 이메일 앞부분으로 보여요)
        </label>
        <div className="flex gap-2">
          <input id={nameId} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className={field} autoComplete="nickname" />
          <button type="submit" disabled={pending || !changed} className={`${primary} shrink-0`}>
            {pending ? '저장 중…' : '저장'}
          </button>
        </div>
        {result && <Status ok={result.ok}>{result.text}</Status>}
      </form>
    </Section>
  );
}

function ThemeSection() {
  const [pref, setPref] = useTheme();
  const options: ThemePref[] = ['light', 'dark', 'system'];
  return (
    <Section id="theme-title" title="화면 테마" desc="이 브라우저에 저장돼요. '기기 설정'은 핸드폰·PC의 다크 모드를 따라가요.">
      <div role="radiogroup" aria-labelledby="theme-title" className="grid grid-cols-3 gap-2">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={pref === o}
            onClick={() => setPref(o)}
            className={`min-h-11 rounded-lg border text-sm font-medium ${pref === o ? 'border-accent bg-accent/10 text-text' : 'border-line-strong text-text-2 hover:bg-panel-2'}`}
          >
            {THEME_LABEL[o]}
          </button>
        ))}
      </div>
    </Section>
  );
}

function PasswordSection() {
  const ids = { cur: useId(), next: useId(), again: useId() };
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const mismatch = again.length > 0 && next !== again;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== again) return;
    setPending(true);
    setResult(null);
    try {
      await authApi.changePassword({ currentPassword: cur, newPassword: next });
      setCur('');
      setNext('');
      setAgain('');
      setResult({ ok: true, text: '비밀번호를 바꿨어요. 다른 기기에서는 다시 로그인해야 해요.' });
    } catch (err) {
      setResult({ ok: false, text: messageOf(err, '비밀번호를 바꾸지 못했어요.') });
    } finally {
      setPending(false);
    }
  }

  return (
    <Section id="password-title" title="비밀번호 바꾸기" desc="바꾸면 이 기기를 뺀 다른 기기의 로그인은 모두 끝나요.">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <label htmlFor={ids.cur} className="flex flex-col gap-1.5 text-sm font-medium">
          지금 비밀번호
          <input id={ids.cur} type="password" value={cur} onChange={(e) => setCur(e.target.value)} className={field} autoComplete="current-password" required />
        </label>
        <label htmlFor={ids.next} className="flex flex-col gap-1.5 text-sm font-medium">
          새 비밀번호 ({PASSWORD_MIN}자 이상)
          <input id={ids.next} type="password" value={next} minLength={PASSWORD_MIN} onChange={(e) => setNext(e.target.value)} className={field} autoComplete="new-password" required />
        </label>
        <label htmlFor={ids.again} className="flex flex-col gap-1.5 text-sm font-medium">
          새 비밀번호 확인
          <input
            id={ids.again}
            type="password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
            aria-invalid={mismatch || undefined}
            className={`${field} ${mismatch ? 'border-warn' : ''}`}
            autoComplete="new-password"
            required
          />
        </label>
        {mismatch && <Status ok={false}>새 비밀번호가 서로 달라요.</Status>}
        {result && <Status ok={result.ok}>{result.text}</Status>}
        <div>
          <button type="submit" disabled={pending || !cur || next.length < PASSWORD_MIN || next !== again} className={primary}>
            {pending ? '바꾸는 중…' : '비밀번호 바꾸기'}
          </button>
        </div>
      </form>
    </Section>
  );
}

function StorageSection() {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    trashApi
      .usage(ctrl.signal)
      .then((r) => setUsage(r.storage))
      .catch(() => !ctrl.signal.aborted && setError(true));
    return () => ctrl.abort();
  }, []);
  const pct = usage ? Math.min(100, (usage.usedBytes / usage.quotaBytes) * 100) : 0;
  return (
    <Section id="storage-title" title="저장 공간" desc="올린 음악·이미지·영상과 휴지통에 있는 것까지 합친 크기예요. 만든 MP4는 포함하지 않아요.">
      {error && <Status ok={false}>저장 공간을 불러오지 못했어요.</Status>}
      {usage && (
        <div className="flex flex-col gap-2">
          <div className="flex justify-between text-sm">
            <span>
              {fmtBytes(usage.usedBytes)} / {fmtBytes(usage.quotaBytes)}
            </span>
            {usage.trashBytes > 0 && <span className="text-text-2">휴지통 {fmtBytes(usage.trashBytes)}</span>}
          </div>
          <div role="progressbar" aria-label="저장 공간 사용량" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded bg-line">
            <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link to="/music" className="text-accent hover:underline">
              내 음악 정리하기
            </Link>
            {usage.trashBytes > 0 && (
              <Link to="/trash" className="text-accent hover:underline">
                휴지통 비우기
              </Link>
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

function DeleteSection() {
  const { signedOut } = useAuth();
  const navigate = useNavigate();
  const ids = { pw: useId(), confirm: useId() };
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await authApi.deleteAccount({ password: pw, confirm: confirm.trim() as typeof DELETE_ACCOUNT_PHRASE });
      // 먼저 첫 화면으로 옮긴 뒤 로그아웃 상태로 (반대로 하면 '로그인 필요' 규칙이 로그인 화면으로 먼저 보낸다)
      navigate('/', { replace: true });
      signedOut();
    } catch (err) {
      setError(messageOf(err, '탈퇴하지 못했어요. 잠시 후 다시 시도해 주세요.'));
      setPending(false);
    }
  }

  return (
    <Section id="delete-title" title="탈퇴">
      <p className="text-sm text-text-2">
        계정과 함께 <strong className="text-text">모든 프로젝트, 올린 음악·이미지·영상, 만든 MP4가 바로 지워지고 되돌릴 수 없어요.</strong> 필요한 영상은 먼저
        내려받아 두세요.
      </p>
      {!open ? (
        <div>
          <button type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-lg border border-danger-line px-4 text-sm font-semibold text-danger hover:bg-danger-soft">
            탈퇴하기…
          </button>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 rounded-xl border border-danger-line bg-danger-soft p-4">
          <label htmlFor={ids.pw} className="flex flex-col gap-1.5 text-sm font-medium">
            비밀번호
            <input id={ids.pw} type="password" value={pw} onChange={(e) => setPw(e.target.value)} className={field} autoComplete="current-password" required />
          </label>
          <label htmlFor={ids.confirm} className="flex flex-col gap-1.5 text-sm font-medium">
            확인을 위해 &quot;{DELETE_ACCOUNT_PHRASE}&quot;라고 입력해 주세요
            <input id={ids.confirm} value={confirm} onChange={(e) => setConfirm(e.target.value)} className={field} autoComplete="off" required />
          </label>
          {error && <Status ok={false}>{error}</Status>}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={pending || !pw || confirm.trim() !== DELETE_ACCOUNT_PHRASE}
              className="min-h-11 rounded-lg bg-danger px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              {pending ? '지우는 중…' : '모든 데이터 지우고 탈퇴'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setPw('');
                setConfirm('');
                setError(null);
              }}
              className="min-h-11 rounded-lg border border-line-strong px-4 text-sm hover:bg-panel-2"
            >
              취소
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}
