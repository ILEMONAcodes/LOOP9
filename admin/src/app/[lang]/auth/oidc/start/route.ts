import { NextRequest, NextResponse } from "next/server";
import { locales, type Locale } from "@/i18n.config";
import { API_BASE } from "@/lib/api/tokens";

function isLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

function safeReturnTo(locale: Locale, value: string | null): string {
  const fallback = `/${locale}/dashboard`;
  const candidate = value?.trim() ?? "";
  if (
    !candidate ||
    candidate.length > 2048 ||
    !candidate.startsWith(`/${locale}/`) ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    candidate.includes("..") ||
    candidate.includes("://") ||
    candidate.startsWith(`/${locale}/auth/oidc`)
  ) {
    return fallback;
  }
  return candidate;
}

/** Lulu marketplace entry. Sends the browser to the API to start Authorization Code + PKCE. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ lang: string }> },
) {
  const { lang } = await context.params;
  const locale = isLocale(lang) ? lang : "de";
  const organizationId = request.nextUrl.searchParams.get("organization_id")?.trim() ?? "";
  const bundleId = request.nextUrl.searchParams.get("bundle_id")?.trim() ?? "";
  const clientId = request.nextUrl.searchParams.get("client_id")?.trim() ?? "";
  const returnTo = safeReturnTo(locale, request.nextUrl.searchParams.get("return_to"));

  if (!organizationId || !/^\d+$/.test(bundleId) || Number(bundleId) <= 0 || !clientId) {
    const login = new URL(`/${locale}/auth/login`, request.url);
    login.searchParams.set("error", "OIDC_LAUNCH_INVALID");
    return NextResponse.redirect(login);
  }

  const target = new URL(`${API_BASE}/auth/oidc/login`);
  target.searchParams.set("organization_id", organizationId);
  target.searchParams.set("bundle_id", bundleId);
  target.searchParams.set("client_id", clientId);
  target.searchParams.set("return_to", returnTo);
  return NextResponse.redirect(target);
}
