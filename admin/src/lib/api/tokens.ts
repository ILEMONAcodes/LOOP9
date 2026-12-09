/**
 * Token plumbing shared by the proxy (edge-safe, fetch only) and the server API client.
 * No `server-only` / `next/headers` imports here on purpose.
 */

export const AT_COOKIE = "lulu_at";
export const RT_COOKIE = "lulu_rt";
/** Slightly under the backend's 15 min access-token lifetime so we refresh before it expires. */
export const AT_MAX_AGE = 14 * 60;
export const RT_MAX_AGE = 30 * 24 * 60 * 60;

export const API_BASE = `${(process.env.API_URL ?? "https://timetracking-test-server.onrender.com").replace(/\/+$/, "")}/api/v1`;

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

// The backend rotates refresh tokens and revokes the whole family on reuse, so parallel
// refreshes with the same token must share a single request.
const inflight = new Map<string, Promise<Tokens | null>>();

export function refreshTokens(refreshToken: string): Promise<Tokens | null> {
  const existing = inflight.get(refreshToken);
  if (existing) return existing;

  const p = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refreshToken }),
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = (await res.json()) as Tokens;
      return data.accessToken && data.refreshToken ? data : null;
    } catch {
      return null;
    }
  })().finally(() => {
    setTimeout(() => inflight.delete(refreshToken), 10_000);
  });

  inflight.set(refreshToken, p);
  return p;
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    // Secure cookies need HTTPS (Vercel). Set COOKIE_SECURE=false to run a production build over plain http.
    secure: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false",
    path: "/",
    maxAge,
  };
}
