// 간편 로그인 버튼 (각 서비스의 버튼 디자인 규정 색) · 오류 안내 문구 · 간편 가입 동의 화면
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { CompleteOAuthSignupInput, OAUTH_PROVIDER_LABEL, type OAuthPendingResponse, type OAuthProvider } from '@outpaly/shared';
import { TextField } from '../../components/TextField.tsx';
import { ApiRequestError, authApi } from '../../services/api.ts';
import { useAuth } from './AuthContext.tsx';
import { AuthLayout, FormError, SubmitButton } from './AuthLayout.tsx';
import { fieldErrorsFrom, splitServerError, type FieldErrors } from './form-errors.ts';

/** 서버에 설정된 간편 로그인 목록 (한 번만 불러 와 나눠 쓴다) */
let cached: Promise<OAuthProvider[]> | null = null;
export function useOAuthProviders(): OAuthProvider[] {
  const [list, setList] = useState<OAuthProvider[]>([]);
  useEffect(() => {
    cached ??= authApi
      .oauthProviders()
      .then((r) => r.providers)
      .catch(() => {
        cached = null;
        return [];
      });
    let alive = true;
    void cached.then((p) => alive && setList(p));
    return () => {
      alive = false;
    };
  }, []);
  return list;
}

const ICON: Record<OAuthProvider, ReactNode> = {
  google: (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  ),
  kakao: (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path fill="#000" d="M12 3C6.5 3 2 6.6 2 11c0 2.8 1.9 5.3 4.7 6.7l-1 3.6c-.1.3.3.6.6.4l4.2-2.8c.5.1 1 .1 1.5.1 5.5 0 10-3.6 10-8S17.5 3 12 3z" />
    </svg>
  ),
  naver: (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
      <path fill="#fff" d="M16.3 12.8 7.4 0H0v24h7.7V11.2L16.6 24H24V0h-7.7z" />
    </svg>
  ),
  dev: <span aria-hidden>🧪</span>
};
const STYLE: Record<OAuthProvider, string> = {
  google: 'border border-[#747775] bg-white text-[#1f1f1f]',
  kakao: 'bg-[#FEE500] text-black/85',
  naver: 'bg-[#03C75A] text-white',
  dev: 'border border-dashed border-line-strong text-text-2'
};

/** "구글로 계속하기" 같은 버튼 묶음. 설정된 서비스가 없으면 아무것도 그리지 않는다 */
export function SocialLoginButtons({ next = '/' }: { next?: string }) {
  const providers = useOAuthProviders();
  if (providers.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {providers.map((p) => (
        // 다른 사이트(구글 등)로 가야 하므로 화면 안 이동이 아니라 페이지 이동
        <a key={p} href={authApi.oauthStartUrl(p, { next })} className={`flex min-h-11 items-center justify-center gap-2.5 rounded-lg px-4 text-[15px] font-semibold hover:brightness-95 ${STYLE[p]}`}>
          {ICON[p]}
          {OAUTH_PROVIDER_LABEL[p]}
          {p === 'dev' ? ' 로그인' : '로 계속하기'}
        </a>
      ))}
      <div className="my-2 flex items-center gap-3 text-xs text-text-3" aria-hidden>
        <span className="h-px flex-1 bg-line" />
        또는 이메일로
        <span className="h-px flex-1 bg-line" />
      </div>
    </div>
  );
}

/** 간편 로그인에서 돌아온 오류 코드 → 안내 문구 */
export function oauthErrorMessage(code: string | null, provider: string | null): string | null {
  if (!code) return null;
  const name = provider && provider in OAUTH_PROVIDER_LABEL ? OAUTH_PROVIDER_LABEL[provider as OAuthProvider] : '간편 로그인';
  switch (code) {
    case 'cancelled':
      return `${name} 로그인을 취소했어요.`;
    case 'email_exists':
      return `이 이메일로 이미 가입된 계정이 있어요. 이메일과 비밀번호로 로그인한 뒤 [설정 → 연결된 로그인]에서 ${name}을(를) 연결해 주세요.`;
    case 'already_linked':
      return `이 ${name} 계정은 다른 OutPaly 계정에 연결돼 있어요.`;
    case 'provider_taken':
      return `이미 다른 ${name} 계정이 연결돼 있어요. 먼저 연결을 해제해 주세요.`;
    case 'not_configured':
      return '아직 준비되지 않은 간편 로그인이에요.';
    default:
      return `${name} 로그인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.`;
  }
}

/** 간편 로그인으로 처음 온 사람: 필수 동의(+ 이메일)를 받고 가입을 마친다 */
export function SocialSignupPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState<OAuthPendingResponse | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [agree, setAgree] = useState({ agreeTerms: false, agreePrivacy: false, agreeAge: false });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const allAgreed = agree.agreeTerms && agree.agreePrivacy && agree.agreeAge;

  useEffect(() => {
    const ctrl = new AbortController();
    authApi
      .oauthPending(ctrl.signal)
      .then((p) => {
        setPending(p);
        setEmail(p.email ?? '');
        setName(p.name ?? '');
      })
      .catch((e: unknown) => !ctrl.signal.aborted && setMissing(e instanceof ApiRequestError ? e.message : '가입 정보를 불러오지 못했어요.'));
    return () => ctrl.abort();
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pending) return;
    const input = { ...(pending.emailVerified ? {} : { email }), displayName: name, ...agree };
    const parsed = CompleteOAuthSignupInput.safeParse(input);
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error));
      return;
    }
    setErrors({});
    setFormError(null);
    setSubmitting(true);
    try {
      const r = await authApi.completeOAuth(input as CompleteOAuthSignupInput);
      setUser(r.user);
      navigate(r.next, { replace: true });
    } catch (err) {
      const { fields, form } = splitServerError(err);
      setErrors(fields);
      setFormError(form);
      setSubmitting(false);
    }
  }

  if (missing) {
    return (
      <AuthLayout title="간편 가입" subtitle="">
        <p role="alert" className="text-sm text-warn">
          {missing}
        </p>
        <Link to="/login" className="mt-4 inline-block text-sm text-accent underline">
          로그인 화면으로
        </Link>
      </AuthLayout>
    );
  }
  if (!pending) {
    return (
      <AuthLayout title="간편 가입" subtitle="">
        <p role="status" className="text-sm text-text-2">
          불러오는 중…
        </p>
      </AuthLayout>
    );
  }
  const providerName = OAUTH_PROVIDER_LABEL[pending.provider];
  return (
    <AuthLayout title="거의 다 됐어요" subtitle={`${providerName} 계정으로 OutPaly 에 가입해요. 아래 내용을 확인해 주세요.`}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <FormError message={formError} />
        {pending.emailVerified && pending.email ? (
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">이메일</span>
            <span className="break-all rounded-lg bg-panel-2 px-3 py-2.5">{pending.email}</span>
            <span className="text-xs text-text-3">{providerName}에서 확인한 이메일이에요.</span>
          </div>
        ) : (
          <TextField
            label="이메일"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
            hint="비밀번호를 잊었을 때 등에 써요. 인증 메일을 보내 드려요."
          />
        )}
        <TextField label="이름 (선택)" autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} error={errors.displayName} />
        <fieldset className="flex flex-col gap-1 rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-medium">약관 동의</legend>
          <label className="flex min-h-11 items-center gap-2.5 border-b border-line pb-1 text-sm font-semibold">
            <input
              type="checkbox"
              checked={allAgreed}
              onChange={(e) => setAgree({ agreeTerms: e.target.checked, agreePrivacy: e.target.checked, agreeAge: e.target.checked })}
              className="size-5 accent-[var(--color-accent)]"
            />
            모두 동의해요
          </label>
          {(
            [
              ['agreeTerms', '이용약관에 동의해요', '/terms'],
              ['agreePrivacy', '개인정보 수집·이용에 동의해요', '/privacy'],
              ['agreeAge', '만 14세 이상이에요', null]
            ] as const
          ).map(([key, label, href]) => (
            <div key={key} className="flex flex-col">
              <div className="flex items-center gap-2">
                <label className="flex min-h-11 flex-1 items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={agree[key]}
                    onChange={(e) => setAgree((a) => ({ ...a, [key]: e.target.checked }))}
                    aria-invalid={errors[key] ? true : undefined}
                    className="size-5 accent-[var(--color-accent)]"
                  />
                  <span>
                    <span className="text-accent">[필수]</span> {label}
                  </span>
                </label>
                {href && (
                  <a href={href} target="_blank" rel="noopener" className="flex min-h-11 items-center px-2 text-xs text-text-2 underline hover:text-text">
                    보기
                  </a>
                )}
              </div>
              {errors[key] && (
                <p role="alert" className="pl-7 text-xs text-warn">
                  {errors[key]}
                </p>
              )}
            </div>
          ))}
        </fieldset>
        <SubmitButton pending={submitting}>가입하기</SubmitButton>
      </form>
    </AuthLayout>
  );
}
