import "server-only";
import { cookies } from "next/headers";
import {
  AT_COOKIE,
  AT_MAX_AGE,
  RT_COOKIE,
  RT_MAX_AGE,
  cookieOptions,
  type Tokens,
} from "@/lib/api/tokens";

export async function readTokens() {
  const jar = await cookies();
  return {
    at: jar.get(AT_COOKIE)?.value,
    rt: jar.get(RT_COOKIE)?.value,
  };
}

/** Only callable from Server Actions / Route Handlers (cookies are read-only while rendering). */
export async function storeTokens(tokens: Tokens) {
  const jar = await cookies();
  jar.set(AT_COOKIE, tokens.accessToken, cookieOptions(AT_MAX_AGE));
  jar.set(RT_COOKIE, tokens.refreshToken, cookieOptions(RT_MAX_AGE));
}

export async function clearTokens() {
  const jar = await cookies();
  jar.delete(AT_COOKIE);
  jar.delete(RT_COOKIE);
}

/** True when the current context allows writing cookies (action / route handler). */
export async function canWriteCookies(): Promise<boolean> {
  try {
    const jar = await cookies();
    const rt = jar.get(RT_COOKIE)?.value;
    if (!rt) return true;
    jar.set(RT_COOKIE, rt, cookieOptions(RT_MAX_AGE));
    return true;
  } catch {
    return false;
  }
}
