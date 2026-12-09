import "server-only";
import { redirect } from "next/navigation";
import { API_BASE, refreshTokens } from "@/lib/api/tokens";
import { ApiError, parseErrorBody } from "@/lib/api/errors";
import { PREVIEW_MODE, previewResponse } from "@/lib/api/preview";
import { canWriteCookies, clearTokens, readTokens, storeTokens } from "@/lib/session";

type Query = Record<string, string | number | boolean | null | undefined>;

export interface ApiInit {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Query;
  /** Skip the Authorization header (login, refresh, password reset). */
  anonymous?: boolean;
  headers?: Record<string, string>;
}

function buildUrl(path: string, query?: Query) {
  const url = new URL(`${API_BASE}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  return url;
}

/** Free-tier hosts can take a while to wake up; fail with a clear message instead of hanging. */
const REQUEST_TIMEOUT_MS = 30_000;

async function send(path: string, init: ApiInit, accessToken?: string) {
  const headers: Record<string, string> = { accept: "application/json", ...init.headers };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;

  try {
    return await fetch(buildUrl(path, init.query), {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    // DNS/connection refused/timeout: surface a specific code instead of a generic "unknown".
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new ApiError(timedOut ? 504 : 503, timedOut ? "NETWORK_TIMEOUT" : "NETWORK_UNREACHABLE");
  }
}

/** Refresh the session and persist the rotated tokens. Returns the new access token or null. */
async function refreshSession(rt: string): Promise<string | null> {
  // Cookies are read-only while rendering; refreshing there would drop the rotated token and
  // get the whole token family revoked. The proxy refreshes before page renders instead.
  if (!(await canWriteCookies())) return null;
  const tokens = await refreshTokens(rt);
  if (!tokens) {
    await clearTokens();
    return null;
  }
  await storeTokens(tokens);
  return tokens.accessToken;
}

async function readBody(res: Response) {
  if (res.status === 204) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Server-side call to the NestJS backend with the session's Bearer token.
 * Throws `ApiError` for non-2xx responses.
 */
export async function apiFetch<T = unknown>(path: string, init: ApiInit = {}): Promise<T> {
  if (PREVIEW_MODE) return previewResponse(init.method ?? "GET", path) as T;

  let accessToken: string | undefined;
  let rt: string | undefined;

  if (!init.anonymous) {
    const tokens = await readTokens();
    rt = tokens.rt;
    accessToken = tokens.at;
    if (!accessToken && rt) accessToken = (await refreshSession(rt)) ?? undefined;
    if (!accessToken) throw new ApiError(401, "UNAUTHENTICATED");
  }

  let res = await send(path, init, accessToken);

  if (res.status === 401 && !init.anonymous && rt) {
    const fresh = await refreshSession(rt);
    if (fresh) res = await send(path, init, fresh);
  }

  const body = await readBody(res);
  if (!res.ok) throw parseErrorBody(res.status, body);
  return body as T;
}

/** For Server Components: send the user to the login page when the session is gone. */
export async function apiFetchOrLogin<T = unknown>(path: string, init?: ApiInit): Promise<T> {
  try {
    return await apiFetch<T>(path, init);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/auth/login?expired=1");
    throw e;
  }
}
