import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  ReactNode,
} from 'react';
import { authApi, extractErrorCode, LoginResult, MeResult, session } from '../lib/api';
import { tokenStore } from '../lib/token-store';

type AuthContextValue = {
  loading: boolean;
  authenticated: boolean;
  me: MeResult | null;
  loginWithPhone: (phone: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<MeResult | null>;
  lastError: { code?: string; message?: string } | null;
  clearError: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [me, setMe] = useState<MeResult | null>(null);
  const [lastError, setLastError] = useState<AuthContextValue['lastError']>(null);

  const refreshMe = useCallback(async (): Promise<MeResult | null> => {
    if (!session.authenticated) return null;
    try {
      const result = await authApi.me();
      setMe(result);
      return result;
    } catch (e) {
      const info = extractErrorCode(e);
      // 401 after the refresh queue exhausted itself means the session is gone.
      if (info.status === 401) {
        await session.clear();
        setAuthenticated(false);
        setMe(null);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const hasSession = await session.bootstrap();
      if (cancelled) return;
      setAuthenticated(hasSession);
      if (hasSession) await refreshMe();
      if (cancelled) return;
      setLoading(false);
    })();
    const unsubscribe = session.subscribe((authenticatedNow) => {
      setAuthenticated(authenticatedNow);
      if (!authenticatedNow) setMe(null);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [refreshMe]);

  const loginWithPhone = useCallback(async (phone: string, password: string) => {
    setLastError(null);
    try {
      const result = await authApi.login({ phone, password });
      await session.setCurrent(result);
      await refreshMe();
      // Fire-and-forget push/device registration (plan.md P3); never blocks login.
      void (async () => {
        try {
          const { mediaApi } = await import('../lib/chat-api');
          await mediaApi.deviceSession();
        } catch {
          // device registration is best-effort
        }
      })();
    } catch (e) {
      const info = extractErrorCode(e);
      setLastError(info);
      if (typeof e === 'object' && e !== null) {
        Object.assign(e, info);
      }
      throw e;
    }
  }, [refreshMe]);

  const logout = useCallback(async () => {
    const refreshToken = session.currentRefreshToken;
    if (refreshToken) {
      // Server-side revocation is best-effort; local cleanup always proceeds.
      await authApi.logout(refreshToken).catch(() => undefined);
    }
    await session.clear();
    await tokenStore.clear();
    setMe(null);
    setAuthenticated(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      authenticated,
      me,
      loginWithPhone,
      logout,
      refreshMe,
      lastError,
      clearError: () => setLastError(null),
    }),
    [loading, authenticated, me, loginWithPhone, logout, refreshMe, lastError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
