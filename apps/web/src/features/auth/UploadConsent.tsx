// 업로드 권리 동의: 파일·이미지·영상을 처음 올리기 전에 한 번만 확인한다.
// 어디서든 `await ensureUploadConsent()` 가 true 일 때만 올리면 된다.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { UPLOAD_CONSENT_ITEMS } from '@outpaly/shared';
import { ApiRequestError } from '../../services/api.ts';
import { useAuth } from './AuthContext.tsx';

interface UploadConsentValue {
  ensureUploadConsent: () => Promise<boolean>;
}

const UploadConsentContext = createContext<UploadConsentValue | null>(null);

export function UploadConsentProvider({ children }: { children: ReactNode }) {
  const { state, acceptUploadConsent } = useAuth();
  const consented = state.user?.uploadConsent === true;
  const consentedRef = useRef(consented);
  consentedRef.current = consented;

  const [open, setOpen] = useState(false);
  const pendingRef = useRef<Promise<boolean> | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const ensureUploadConsent = useCallback((): Promise<boolean> => {
    if (consentedRef.current) return Promise.resolve(true);
    if (pendingRef.current) return pendingRef.current;
    const p = new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
    pendingRef.current = p;
    setOpen(true);
    return p;
  }, []);

  const finish = useCallback((ok: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    pendingRef.current = null;
    setOpen(false);
    resolve?.(ok);
  }, []);

  const value = useMemo(() => ({ ensureUploadConsent }), [ensureUploadConsent]);
  return (
    <UploadConsentContext.Provider value={value}>
      {children}
      <ConsentDialog open={open} onAccept={acceptUploadConsent} onDone={finish} />
    </UploadConsentContext.Provider>
  );
}

export function useUploadConsent(): UploadConsentValue {
  const ctx = useContext(UploadConsentContext);
  if (!ctx) throw new Error('useUploadConsent 는 UploadConsentProvider 안에서만 쓸 수 있어요.');
  return ctx;
}

function ConsentDialog(props: { open: boolean; onAccept: () => Promise<void>; onDone: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) {
      setChecked(false);
      setError(null);
      setPending(false);
      d.showModal();
    }
    if (!props.open && d.open) d.close();
  }, [props.open]);

  async function accept() {
    setPending(true);
    setError(null);
    try {
      await props.onAccept();
      props.onDone(true);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : '저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) props.onDone(false);
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      {props.open && (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-y-auto p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            파일 사용 권리 확인
          </h2>
          <p className="text-sm text-text-2">음원·이미지·영상을 처음 올리기 전에 한 번만 확인할게요.</p>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-text-2">
            {UPLOAD_CONSENT_ITEMS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="size-5 shrink-0 accent-accent" />
            위 내용을 확인했고 동의해요
          </label>
          {error && (
            <p role="alert" className="text-sm text-warn">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => props.onDone(false)}
              disabled={pending}
              className="min-h-11 rounded-lg border border-line-strong px-4 text-sm font-semibold hover:bg-panel-2 disabled:opacity-60"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => void accept()}
              disabled={!checked || pending}
              className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-60"
            >
              {pending ? '저장 중…' : '동의하고 계속'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
