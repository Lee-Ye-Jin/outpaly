import { useState } from 'react';
import { ApiRequestError, authApi } from '../../services/api.ts';
import { useAuth } from './AuthContext.tsx';

/** 인증 메일 다시 보내기 버튼 + 결과 문구 */
export function ResendVerificationButton({ className = '' }: { className?: string }) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  async function resend() {
    setPending(true);
    setResult(null);
    try {
      await authApi.resendVerification();
      setResult('보냈어요. 메일함(스팸함 포함)을 확인해 주세요.');
    } catch (e) {
      setResult(e instanceof ApiRequestError ? e.message : '보내지 못했어요.');
    } finally {
      setPending(false);
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <button type="button" onClick={() => void resend()} disabled={pending} className={`min-h-10 rounded-lg border border-line-strong px-3 text-sm hover:bg-panel-2 disabled:opacity-60 ${className}`}>
        {pending ? '보내는 중…' : '인증 메일 다시 받기'}
      </button>
      {result && (
        <span role="status" className="text-sm text-text-2">
          {result}
        </span>
      )}
    </span>
  );
}

/** 이메일 인증을 안 한 계정에 보이는 안내 막대 (이 화면에서 닫을 수 있다) */
export function VerifyEmailNotice() {
  const { state } = useAuth();
  const [closed, setClosed] = useState(false);
  const user = state.user;
  if (!user || user.emailVerified || closed) return null;
  return (
    <div className="border-b border-warn-line bg-warn-soft">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm sm:px-6">
        <p className="min-w-0 flex-1">
          <strong>이메일 인증이 필요해요.</strong> <span className="break-all">{user.email}</span> 로 보낸 메일의 버튼을 눌러 주세요. 비밀번호를 잊었을 때 이 이메일로
          찾을 수 있어요.
        </p>
        <ResendVerificationButton />
        <button type="button" onClick={() => setClosed(true)} aria-label="안내 닫기" className="flex min-h-10 min-w-10 items-center justify-center rounded-lg text-text-2 hover:bg-panel-2">
          ✕
        </button>
      </div>
    </div>
  );
}
