import axios, {
  AxiosError,
  AxiosInstance,
  InternalAxiosRequestConfig,
} from 'axios';
import { apiUrl } from './config';
import { tokenStore } from './token-store';
import type { PickedAvatar } from './avatar';

/**
 * Plan.md §3 shared contract — the status / auth error codes the backend emits.
 */
export const AUTH_ERROR_CODES = [
  'AUTH_PHONE_IN_USE',
  'AUTH_PENDING_VERIFICATION',
  'AUTH_PENDING_APPROVAL',
  'AUTH_ACCOUNT_DEACTIVATED',
  'AUTH_CODE_INVALID',
  'AUTH_CODE_EXPIRED',
  'AUTH_CODE_ATTEMPTS_EXCEEDED',
  'AUTH_SMS_UNAVAILABLE',
  'AUTH_REGISTRATION_DISABLED',
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_PASSWORD_TOO_SHORT',
  'PERSONNEL_NUMBER_IN_USE',
  'USER_NOT_PENDING_APPROVAL',
  'USER_NOT_DEACTIVATED',
  'VALIDATION',
] as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

export type ApiError = {
  code?: string;
  message?: string;
  status?: number;
  data?: unknown;
};

type ApiErrorBody = {
  code?: string;
  message?: string | string[];
  error?: { code?: string; message?: string };
};

/**
 * Nest guard/validation responses (and canned HTTP errors) have no `code`
 * field — derive the dictionary code from the status like the admin does
 * (admin/src/lib/api/errors.ts parseErrorBody).
 */
function fallbackCodeForStatus(
  status?: number,
  data?: ApiErrorBody,
): string | undefined {
  if (status === 400 && Array.isArray(data?.message)) return 'VALIDATION';
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  return status ? `HTTP_${status}` : undefined;
}

/**
 * Log a server/API error to the console as readable JSON — url, status,
 * request payload and the server response body — so failures can be
 * diagnosed from the device logs (mirrors login.tsx's error logging).
 */
export function logApiError(error: unknown): void {
  if (!axios.isAxiosError(error)) return;
  const payload = {
    request: error.config
      ? { method: error.config.method?.toUpperCase(), url: error.config.url, body: error.config.data }
      : undefined,
    status: error.response?.status,
    serverResponse: error.response?.data ?? error.message,
  };
  console.log('[api] error:\n' + JSON.stringify(payload, null, 2));
}

export function extractErrorCode(error: unknown): ApiError {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as ApiErrorBody | undefined;
    const rawMessage = data?.message ?? data?.error?.message;
    const message = Array.isArray(rawMessage) ? rawMessage.join(', ') : rawMessage ?? error.message;
    return {
      code: data?.code ?? data?.error?.code ?? fallbackCodeForStatus(error.response?.status, data),
      message,
      status: error.response?.status,
      data: error.response?.data,
    };
  }
  return { message: String(error) };
}

export type LoginResult = {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
};

export type RegisterResult = {
  phoneMasked: string;
  message: string;
  devCode?: string;
  autoVerified?: boolean;
  project?: {
    id: string;
    name: string;
    code: string;
  };
};

export type MeResult = {
  id: string;
  email: string | null;
  phone: string | null;
  role: string;
  firstName: string;
  lastName: string;
  name?: string;
  status: string;
  locale?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  driverLicense?: boolean | null;
  bankIban?: string | null;
  bankBic?: string | null;
  bankAccountHolder?: string | null;
  assignedVehicle?: unknown;
  [key: string]: unknown;
};

type RetriableConfig = InternalAxiosRequestConfig & {
  _retryCount?: number;
};

export type RefreshHandler = (
  refreshToken: string,
) => Promise<{ accessToken: string; refreshToken: string; expiresIn: number }>;

function createRefreshQueue(client: AxiosInstance, refreshToken: RefreshHandler) {
  let inflight: Promise<void> | null = null;
  const waiting: { resolve: () => void; reject: (e: unknown) => void }[] = [];

  function finish(error: unknown) {
    const current = waiting.splice(0);
    if (error) current.forEach((w) => w.reject(error));
    else current.forEach((w) => w.resolve());
  }

  async function run(token: string): Promise<void> {
    try {
      await refreshToken(token);
      finish(undefined);
    } catch (e) {
      finish(e);
      await tokenStore.clear().catch(() => undefined);
      throw e;
    }
  }

  return {
    /** Refresh once for all queued 401s; resolves when the refresh settles. */
    async enqueue(token: string): Promise<void> {
      if (!inflight) {
        inflight = run(token).finally(() => {
          inflight = null;
        });
      }
      return inflight;
    },
    get active() {
      return inflight !== null;
    },
  };
}

/** Interceptor: on 401, refresh once (coalesced) and retry the request. */
export function createAuthedClient(tokens?: {
  getAccessToken: () => Promise<string | null>;
  refresh: RefreshHandler;
  onSessionExpired?: () => void;
}): AxiosInstance {
  const client = axios.create({ baseURL: undefined, timeout: 15_000 });

  client.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
    const token = (await tokens?.getAccessToken()) ?? null;
    if (token && !config.url?.includes('/auth/login') && !config.url?.includes('/auth/refresh')) {
      config.headers.set?.('Authorization', `Bearer ${token}`);
      if (typeof config.headers?.set !== 'function') {
        (config.headers as any).Authorization = `Bearer ${token}`;
      }
    }
    return config;
  });

  if (tokens?.refresh) {
    const queue = createRefreshQueue(client, tokens.refresh);
    client.interceptors.response.use(
      undefined,
      async (error: AxiosError) => {
        const config = error.config as RetriableConfig | undefined;
        const status = error.response?.status;
        if (!config || status !== 401 || /\/auth\/(login|refresh)/.test(config.url ?? '')) {
          logApiError(error);
          throw error;
        }
        const retryCount = config._retryCount ?? 0;
        if (retryCount >= 1) {
          await tokenStore.clear().catch(() => undefined);
          tokens.onSessionExpired?.();
          logApiError(error);
          throw error;
        }
        config._retryCount = retryCount + 1;
        const currentRefresh = await new Promise<string | null>(async (resolve) => {
          const stored = await tokenStore.load().catch(() => null);
          resolve(stored?.refreshToken ?? null);
        });
        if (!currentRefresh) {
          tokens.onSessionExpired?.();
          logApiError(error);
          throw error;
        }
        try {
          await queue.enqueue(currentRefresh);
        } catch (refreshError) {
          tokens.onSessionExpired?.();
          logApiError(refreshError);
          throw refreshError;
        }
        const stored = await tokenStore.load().catch(() => null);
        if (!stored) {
          tokens.onSessionExpired?.();
          logApiError(error);
          throw error;
        }
        config.headers.Authorization = `Bearer ${stored.accessToken}`;
        return client.request(config);
      },
    );
  }
  return client;
}

/** Shared client used by screens. */
export const api = createAuthedClient({
  getAccessToken: async () => session.currentAccessToken,
  refresh: async (refreshToken) => {
    const next = await authApi.refresh(refreshToken);
    await session.setCurrent(next);
    return next;
  },
  onSessionExpired: () => {
    void session.clear();
  },
});

export const authApi = {
  login: (payload: { phone?: string; email?: string; password: string }) =>
    api.post<LoginResult>(apiUrl('/auth/login'), payload).then((r) => r.data),
  refresh: (refreshToken: string) =>
    api
      .post<LoginResult>(apiUrl('/auth/refresh'), { refreshToken })
      .then((r) => r.data),
  logout: (refreshToken: string) =>
    api.post<void>(apiUrl('/auth/logout'), { refreshToken }),
  register: (payload: {
    phone: string;
    password: string;
    firstName: string;
    lastName: string;
    personnelNumber?: string;
    driverLicense?: boolean | null;
    acceptedTerms: boolean;
    avatar?: PickedAvatar | null;
    projectCode?: string;
  }) => {
    const form = new FormData();
    form.append('phone', payload.phone);
    form.append('password', payload.password);
    form.append('firstName', payload.firstName);
    form.append('lastName', payload.lastName);
    if (payload.personnelNumber) form.append('personnelNumber', payload.personnelNumber);
    if (payload.driverLicense !== undefined && payload.driverLicense !== null) {
      form.append('driverLicense', String(payload.driverLicense));
    }
    form.append('acceptedTerms', String(payload.acceptedTerms));
    if (payload.projectCode) form.append('projectCode', payload.projectCode.trim());
    if (payload.avatar?.uri) {
      form.append('avatar', {
        uri: payload.avatar.uri,
        name: 'profile-avatar.jpg',
        type: 'image/jpeg',
      } as unknown as Blob);
    }
    return api.post<RegisterResult>(apiUrl('/auth/register'), form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data);
  },
  getProjectByCode: (code: string) =>
    api
      .get<{ id: string; name: string; code: string; address?: string | null }>(
        apiUrl(`/auth/project-code/${encodeURIComponent(code)}`),
      )
      .then((r) => r.data),
  verifyPhone: (payload: { phone: string; code: string }) =>
    api
      .post<{ message: string; status: string; devCode?: string }>(
        apiUrl('/auth/verify-phone'),
        payload,
      )
      .then((r) => r.data),
  me: () => api.get<MeResult>(apiUrl('/auth/me')).then((r) => r.data),
  updateMe: (
    payload: Partial<{
      firstName: string;
      lastName: string;
      phone: string | null;
      address: string | null;
      locale: string;
      avatarId: string | null;
      bankIban: string | null;
      bankBic: string | null;
      bankAccountHolder: string | null;
    }>,
  ) => api.patch<MeResult>(apiUrl('/auth/me'), payload).then((r) => r.data),
  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    api.post<LoginResult>(apiUrl('/auth/password/change'), payload).then((r) => r.data),
  requestPasswordReset: (payload: { email: string }) =>
    api
      .post<{ message: string; resetToken?: string }>(apiUrl('/auth/password/reset-request'), payload)
      .then((r) => r.data),
  confirmPasswordReset: (payload: { token: string; newPassword: string }) =>
    api.post<void>(apiUrl('/auth/password/reset-confirm'), payload).then((r) => r.data),
};

/** Session manager: keeps the token store in sync for screens / client. */
class Session {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private listeners = new Set<(authenticated: boolean) => void>();

  async bootstrap(): Promise<boolean> {
    const tokens = await tokenStore.load();
    this.accessToken = tokens?.accessToken ?? null;
    this.refreshToken = tokens?.refreshToken ?? null;
    return !!this.refreshToken;
  }

  get authenticated(): boolean {
    return !!this.refreshToken;
  }

  async setCurrent(result: LoginResult): Promise<void> {
    this.accessToken = result.accessToken;
    this.refreshToken = result.refreshToken;
    await tokenStore.save(result);
    this.emit(true);
  }

  async clear(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
    await tokenStore.clear();
    this.emit(false);
  }

  get currentAccessToken() {
    return this.accessToken;
  }

  get currentRefreshToken() {
    return this.refreshToken;
  }

  subscribe(fn: (authenticated: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(value: boolean) {
    this.listeners.forEach((fn) => fn(value));
  }
}

export const session = new Session();

export function hasAuthError(
  error: unknown,
  codes: readonly AuthErrorCode[],
): AuthErrorCode | null {
  const info = extractErrorCode(error);
  const found = info.code && (codes as readonly string[]).includes(info.code);
  return found ? (info.code as AuthErrorCode) : null;
}
