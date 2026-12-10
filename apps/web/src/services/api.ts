import type {
  ApiError,
  AuthResponse,
  ChangePasswordInput,
  CompleteOAuthSignupInput,
  CreateProjectInput,
  DeleteAccountInput,
  HealthResponse,
  LoginInput,
  OAuthPendingResponse,
  OAuthProvider,
  OAuthProvidersResponse,
  ProjectListResponse,
  ProjectResponse,
  RegisterInput,
  RequestPasswordResetInput,
  ResetPasswordInput,
  UpdateProfileInput,
  VerifyEmailInput,
  UpdateProjectInput
} from '@outpaly/shared';
import { UPLOAD_CONSENT_VERSION } from '@outpaly/shared';

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public field?: string,
    /** 오류 응답 본문 전체 (409 의 최신 project 등) */
    public body?: unknown
  ) {
    super(message);
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  /** 페이지를 떠나는 중에도 요청을 끝까지 보낸다 (편집기 닫을 때 마지막 저장) */
  keepalive?: boolean;
}

export async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
      keepalive: init.keepalive
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ApiRequestError(0, 'NETWORK', '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.');
  }

  if (res.status === 204) return undefined as T;
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  const data: unknown = isJson ? await res.json() : null;

  if (!res.ok) {
    const err = (data as ApiError | null)?.error;
    throw new ApiRequestError(
      res.status,
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `요청을 처리하지 못했어요 (HTTP ${res.status}).`,
      err?.field,
      data
    );
  }
  return data as T;
}

/** 503 도 본문이 HealthResponse 이므로 상태 코드와 무관하게 읽는다 */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await fetch('/api/health', { signal });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) {
    throw new Error(`API 서버에 연결할 수 없어요 (HTTP ${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}

export const authApi = {
  me: (signal?: AbortSignal) => request<AuthResponse>('/api/auth/me', { signal }),
  login: (body: LoginInput) => request<AuthResponse>('/api/auth/login', { method: 'POST', body }),
  register: (body: RegisterInput) => request<AuthResponse>('/api/auth/register', { method: 'POST', body }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  uploadConsent: () => request<AuthResponse>('/api/auth/upload-consent', { method: 'POST', body: { version: UPLOAD_CONSENT_VERSION } }),
  updateProfile: (body: UpdateProfileInput) => request<AuthResponse>('/api/auth/me', { method: 'PATCH', body }),
  changePassword: (body: ChangePasswordInput) => request<void>('/api/auth/password', { method: 'POST', body }),
  deleteAccount: (body: DeleteAccountInput) => request<void>('/api/auth/me', { method: 'DELETE', body }),
  verifyEmail: (body: VerifyEmailInput) => request<AuthResponse | { verified: true }>('/api/auth/verify-email', { method: 'POST', body }),
  resendVerification: () => request<void>('/api/auth/verify-email/resend', { method: 'POST' }),
  requestPasswordReset: (body: RequestPasswordResetInput) => request<void>('/api/auth/password-reset', { method: 'POST', body }),
  resetPassword: (body: ResetPasswordInput) => request<void>('/api/auth/password-reset/confirm', { method: 'POST', body }),
  oauthProviders: (signal?: AbortSignal) => request<OAuthProvidersResponse>('/api/auth/oauth/providers', { signal }),
  oauthPending: (signal?: AbortSignal) => request<OAuthPendingResponse>('/api/auth/oauth/pending', { signal }),
  completeOAuth: (body: CompleteOAuthSignupInput) => request<AuthResponse & { next: string }>('/api/auth/oauth/complete', { method: 'POST', body }),
  unlinkOAuth: (provider: OAuthProvider) => request<AuthResponse>(`/api/auth/oauth/${provider}`, { method: 'DELETE' }),
  /** 간편 로그인 시작 주소 (페이지 이동으로 연다) */
  oauthStartUrl: (provider: OAuthProvider, opts: { mode?: 'login' | 'link'; next?: string } = {}) =>
    `/api/auth/oauth/${provider}/start?${new URLSearchParams({ mode: opts.mode ?? 'login', next: opts.next ?? '/' })}`
};

const projectPath = (id: string) => `/api/projects/${encodeURIComponent(id)}`;

export const projectsApi = {
  list: (signal?: AbortSignal) => request<ProjectListResponse>('/api/projects', { signal }),
  create: (body: CreateProjectInput) => request<ProjectResponse>('/api/projects', { method: 'POST', body }),
  get: (id: string, signal?: AbortSignal) => request<ProjectResponse>(projectPath(id), { signal }),
  update: (id: string, body: UpdateProjectInput, opts: { keepalive?: boolean } = {}) =>
    request<ProjectResponse>(projectPath(id), { method: 'PATCH', body, keepalive: opts.keepalive }),
  remove: (id: string) => request<void>(projectPath(id), { method: 'DELETE' }),
  duplicate: (id: string) => request<ProjectResponse>(`${projectPath(id)}/duplicate`, { method: 'POST' })
};
