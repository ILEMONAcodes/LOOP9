"use client";

import { useCallback, useEffect, useState } from "react";

/** Redirects to the login page once the session is gone (refresh token expired/revoked). */
function handleUnauthenticated() {
  const locale = window.location.pathname.split("/")[1] || "";
  // A full navigation on purpose: it drops all client state tied to the dead session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.href = `/${locale}/auth/login`;
}

/** Fetch JSON from one of our own route handlers. Throws `{status, code}` on non-2xx. */
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  if (res.status === 401) {
    handleUnauthenticated();
    throw Object.assign(new Error("UNAUTHENTICATED"), { status: 401, code: "UNAUTHENTICATED" });
  }
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    throw Object.assign(new Error(body?.message ?? body?.code ?? "REQUEST_FAILED"), {
      status: res.status,
      code: (body?.code as string) ?? "UNKNOWN",
    });
  }
  return body as T;
}

/**
 * Polls `url` while the tab is visible. Pass `null` to pause.
 * Refetches immediately when the tab becomes visible again or when `refresh()` is called.
 */
export function usePolling<T>(url: string | null, intervalMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<{ status: number; code: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(async () => {
    setNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;

    const load = async () => {
      try {
        const next = await fetchJson<T>(url);
        if (cancelled) return;
        setData(next);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        const err = e as { status?: number; code?: string };
        setError({ status: err.status ?? 0, code: err.code ?? "UNKNOWN" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    const id = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [url, intervalMs, nonce]);

  return { data, error, loading, refresh };
}
