// 메일 링크로 여는 화면들: 비밀번호 찾기(메일 요청) · 새 비밀번호 정하기 · 이메일 인증
// 링크의 토큰은 주소의 # 뒤에 있다 (서버 로그·Referer 에 남지 않게). 화면에서 읽어 API 로 보낸다
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { PASSWORD_MIN, RequestPasswordResetInput, ResetPasswordInput } from '@outpaly/shared';
import { TextField } from '../../components/TextField.tsx';
import { ApiRequestError, authApi } from '../../services/api.ts';
import { useAuth } from './AuthContext.tsx';
import { AuthLayout, FormError, SubmitButton } from './AuthLayout.tsx';
import { fieldErrorsFrom, type FieldErrors } from './form-errors.ts';

const tokenFromHash = () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
const messageOf = (e: unknown, fallback: string) => (e instanceof ApiRequestError ? e.message : fallback);

/** 비밀번호 찾기: 이메일을 받아 재설정 링크를 보낸다 (가입 여부는 알려 주지 않는다) */
export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = RequestPasswordResetInput.safeParse({ email });
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error));
      return;
    }
    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      await authApi.requestPasswordReset({ email });
      setSent(true);
    } catch (err) {
      setFormError(messageOf(err, '요청하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthLayout title="비밀번호 찾기" subtitle="가입한 이메일로 새 비밀번호를 정하는 링크를 보내 드려요.">
      {sent ? (
        <div role="status" className="flex flex-col gap-3 text-sm">
          <p>
            <strong>{email}</strong> 로 가입돼 있다면 메일을 보냈어요. 메일의 버튼을 눌러 새 비밀번호를 정해 주세요.
          </p>
          <p className="text-text-2">메일이 안 보이면 스팸함도 확인해 주세요. 링크는 1시간 동안 쓸 수 있어요.</p>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <FormError message={formError} />
          <TextField label="이메일" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} autoFocus />
          <SubmitButton pending={pending}>재설정 링크 받기</SubmitButton>
        </form>
      )}
      <p className="mt-6 text-center text-sm text-text-2">
        <Link to="/login" className="font-medium text-accent hover:underline">
          로그인으로 돌아가기
        </Link>
      </p>
    </AuthLayout>
  );
}

/** 새 비밀번호 정하기 (메일 링크) */
export function ResetPasswordPage() {
  const [token] = useState(tokenFromHash);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = ResetPasswordInput.safeParse({ token, newPassword: password });
    const next: FieldErrors = parsed.success ? {} : fieldErrorsFrom(parsed.error);
    if (password !== again) next.again = '새 비밀번호가 서로 달라요.';
    if (next.token) {
      setFormError(next.token);
      return;
    }
    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }
    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      await authApi.resetPassword({ token, newPassword: password });
      // 주소에서 토큰을 지운다 (뒤로 가기·공유로 남지 않게)
      history.replaceState(null, '', window.location.pathname);
      setDone(true);
    } catch (err) {
      setFormError(messageOf(err, '비밀번호를 바꾸지 못했어요.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthLayout title="새 비밀번호" subtitle="앞으로 쓸 비밀번호를 정해 주세요.">
      {done ? (
        <div role="status" className="flex flex-col gap-4 text-sm">
          <p>비밀번호를 바꿨어요. 보안을 위해 모든 기기에서 로그아웃했어요. 새 비밀번호로 로그인해 주세요.</p>
          <Link to="/login" className="min-h-11 content-center rounded-lg bg-accent text-center font-semibold text-accent-ink hover:brightness-110">
            로그인하기
          </Link>
        </div>
      ) : !token ? (
        <p role="alert" className="text-sm text-warn">
          링크가 올바르지 않아요. 메일의 버튼을 다시 눌러 주시거나{' '}
          <Link to="/forgot-password" className="underline">
            비밀번호 찾기
          </Link>
          를 다시 해 주세요.
        </p>
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <FormError message={formError} />
          <TextField
            label="새 비밀번호"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.newPassword}
            hint={`${PASSWORD_MIN}자 이상`}
            autoFocus
          />
          <TextField label="새 비밀번호 확인" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} error={errors.again} />
          <SubmitButton pending={pending}>비밀번호 바꾸기</SubmitButton>
        </form>
      )}
    </AuthLayout>
  );
}

/** 이메일 인증 (메일 링크). 열자마자 한 번 확인한다 */
export function VerifyEmailPage() {
  const { state, setUser } = useAuth();
  const [status, setStatus] = useState<'checking' | 'ok' | 'error'>('checking');
  const [message, setMessage] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current || state.status === 'loading') return;
    started.current = true;
    const token = tokenFromHash();
    history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setStatus('error');
      setMessage('링크가 올바르지 않아요. 메일의 버튼을 다시 눌러 주세요.');
      return;
    }
    authApi
      .verifyEmail({ token })
      .then((r) => {
        if ('user' in r) setUser(r.user);
        setStatus('ok');
      })
      .catch((e: unknown) => {
        setStatus('error');
        setMessage(messageOf(e, '인증하지 못했어요. 잠시 후 다시 시도해 주세요.'));
      });
  }, [state.status, setUser]);

  const loggedIn = state.status === 'authenticated';
  return (
    <AuthLayout title="이메일 인증" subtitle="가입한 이메일이 본인 것인지 확인해요.">
      {status === 'checking' && (
        <p role="status" className="text-sm text-text-2">
          확인하는 중…
        </p>
      )}
      {status === 'ok' && (
        <div role="status" className="flex flex-col gap-4 text-sm">
          <p className="text-ok">이메일 인증을 마쳤어요.</p>
          <Link to={loggedIn ? '/' : '/login'} className="min-h-11 content-center rounded-lg bg-accent text-center font-semibold text-accent-ink hover:brightness-110">
            {loggedIn ? '홈으로' : '로그인하기'}
          </Link>
        </div>
      )}
      {status === 'error' && (
        <div className="flex flex-col gap-3 text-sm">
          <p role="alert" className="text-warn">
            {message}
          </p>
          <Link to={loggedIn ? '/settings' : '/login'} className="text-accent underline">
            {loggedIn ? '설정에서 인증 메일 다시 받기' : '로그인한 뒤 설정에서 인증 메일 다시 받기'}
          </Link>
        </div>
      )}
    </AuthLayout>
  );
}
