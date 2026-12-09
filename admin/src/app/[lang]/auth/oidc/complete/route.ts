import { NextRequest, NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { locales, type Locale } from "@/i18n.config";
import { API_BASE } from "@/lib/api/tokens";
import { storeTokens } from "@/lib/session";

function isLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

function destination(lang: string, requested: string | null): string {
  const fallback = `/${lang}/dashboard`;
  if (!requested) return fallback;
  if (
    requested.length > 2048 ||
    !requested.startsWith(`/${lang}/`) ||
    requested.startsWith("//") ||
    requested.includes("\\") ||
    requested.includes("..") ||
    requested.includes("://") ||
    requested.startsWith(`/${lang}/auth/oidc`)
  ) {
    return fallback;
  }
  return requested;
}

/** Exchanges the one-time API code for the existing admin session cookies. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ lang: string }> },
) {
  const { lang } = await context.params;
  const locale = isLocale(lang) ? lang : "de";
  const authError = request.nextUrl.searchParams.get("auth_error") ?? request.nextUrl.searchParams.get("error");
  const code = request.nextUrl.searchParams.get("code")?.trim() ?? "";
  const returnTo = destination(locale, request.nextUrl.searchParams.get("return_to"));

  const loginWith = (error: string) => {
    const login = new URL(`/${locale}/auth/login`, request.url);
    login.searchParams.set("error", error.slice(0, 300));
    return NextResponse.redirect(login);
  };

  if (!code || authError) return loginWith(authError || "OIDC_LOGIN_FAILED");

  try {
    const res = await fetch(`${API_BASE}/auth/oidc/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code }),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as { accessToken?: string; refreshToken?: string; code?: string } | null;
    if (!res.ok || !body?.accessToken || !body.refreshToken) {
      const codeName = typeof body?.code === "string" ? body.code : "OIDC_HANDOFF_INVALID";
      return loginWith(codeName);
    }
    await storeTokens({ accessToken: body.accessToken, refreshToken: body.refreshToken });
  } catch {
    return loginWith("NETWORK_UNREACHABLE");
  }

  redirect(returnTo);
}
