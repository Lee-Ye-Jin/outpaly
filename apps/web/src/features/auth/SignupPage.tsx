import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { PASSWORD_MIN, RegisterInput } from '@outpaly/shared';
import { TextField } from '../../components/TextField.tsx';
import { useAuth } from './AuthContext.tsx';
import { AuthLayout, FormError, SubmitButton } from './AuthLayout.tsx';
import { SocialLoginButtons } from './SocialLogin.tsx';
import { fieldErrorsFrom, splitServerError, type FieldErrors } from './form-errors.ts';

export function SignupPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agree, setAgree] = useState({ agreeTerms: false, agreePrivacy: false, agreeAge: false });
  const allAgreed = agree.agreeTerms && agree.agreePrivacy && agree.agreeAge;
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = RegisterInput.safeParse({ email, password, displayName, ...agree });
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error));
      return;
    }
    setErrors({});
    setPending(true);
    try {
      await register({ email, password, displayName, ...agree } as Parameters<typeof register>[0]);
      navigate(from, { replace: true });
    } catch (err) {
      const { fields, form } = splitServerError(err);
      setErrors(fields);
      setFormError(form);
      setPending(false);
    }
  }

  return (
    <AuthLayout title="회원가입" subtitle="음악을 모아 나만의 플레이리스트 영상을 만들어요.">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <FormError message={formError} />
        <SocialLoginButtons next={from} />
        <TextField
          label="이름 (선택)"
          autoComplete="nickname"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={errors.displayName}
          autoFocus
        />
        <TextField
          label="이메일"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <TextField
          label="비밀번호"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          hint={`${PASSWORD_MIN}자 이상`}
        />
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
              ['agreeTerms', '이용약관', '/terms'],
              ['agreePrivacy', '개인정보 수집·이용', '/privacy'],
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
                    {href ? '에 동의해요' : ''}
                  </span>
                </label>
                {href && (
                  // 새 창으로 열어 쓰던 가입 양식이 지워지지 않게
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
        <SubmitButton pending={pending}>가입하기</SubmitButton>
        <p className="text-xs text-text-3">음원·이미지를 올릴 때는 사용 권리가 있는 파일만 올려 주세요.</p>
      </form>
      <p className="mt-6 text-center text-sm text-text-2">
        이미 계정이 있나요?{' '}
        <Link to="/login" state={location.state} className="font-medium text-accent hover:underline">
          로그인
        </Link>
      </p>
    </AuthLayout>
  );
}
