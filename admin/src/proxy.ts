import { match } from "@formatjs/intl-localematcher";
import Negotiator from "negotiator";
import { NextRequest, NextResponse } from "next/server";

import { locales, Locale, defaultLocale } from "@/i18n.config";
import {
  AT_COOKIE,
  AT_MAX_AGE,
  RT_COOKIE,
  RT_MAX_AGE,
  cookieOptions,
  refreshTokens,
} from "@/lib/api/tokens";
import { PREVIEW_MODE } from "@/lib/api/preview";
export { locales, defaultLocale };
export type { Locale };

function getLocale(request: NextRequest): string {
  // Check cookie first if user previously selected a language
  const cookieLocale = request.cookies.get("NEXT_LOCALE")?.value;
  if (cookieLocale && (locales as readonly string[]).includes(cookieLocale)) {
    return cookieLocale;
  }

  // Negotiate with Accept-Language header
  const negotiatorHeaders: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    negotiatorHeaders[key] = value;
  });

  const languages = new Negotiator({ headers: negotiatorHeaders }).languages();
  try {
    return match(languages, locales as unknown as string[], defaultLocale);
  } catch {
    return defaultLocale;
  }
}

/**
 * Optimistic session gate for the dashboard. Keeps the access token fresh (the refresh token
 * rotates, so this is the one place pages can safely refresh) and bounces anonymous visitors.
 * Real authorization happens in the data layer (`getCurrentUser` / `apiFetch`).
 */
async function guardDashboard(request: NextRequest, locale: string) {
  const rt = request.cookies.get(RT_COOKIE)?.value;
  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = `/${locale}/auth/login`;
  loginUrl.search = "";

  if (!rt) return NextResponse.redirect(loginUrl);
  if (request.cookies.get(AT_COOKIE)?.value) return NextResponse.next();

  const tokens = await refreshTokens(rt);
  if (!tokens) {
    const res = NextResponse.redirect(loginUrl);
    res.cookies.delete(AT_COOKIE);
    res.cookies.delete(RT_COOKIE);
    return res;
  }

  // Make the new tokens visible to this request's render as well as the browser.
  request.cookies.set(AT_COOKIE, tokens.accessToken);
  request.cookies.set(RT_COOKIE, tokens.refreshToken);
  const res = NextResponse.next({ request: { headers: request.headers } });
  res.cookies.set(AT_COOKIE, tokens.accessToken, cookieOptions(AT_MAX_AGE));
  res.cookies.set(RT_COOKIE, tokens.refreshToken, cookieOptions(RT_MAX_AGE));
  return res;
}

function extractOidcLaunchParams(searchParams: URLSearchParams) {
  const organizationId = searchParams.get("organization_id")?.trim() ?? "";
  const bundleId = searchParams.get("bundle_id")?.trim() ?? "";
  const clientId = searchParams.get("client_id")?.trim() ?? "";
  if (!organizationId || !/^\d+$/.test(bundleId) || Number(bundleId) <= 0 || !clientId) {
    return null;
  }
  return { organizationId, bundleId, clientId };
}

export async function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  // Check if pathname has a supported locale prefix
  const matchedLocale = locales.find(
    (locale) => pathname.startsWith(`/${locale}/`) || pathname === `/${locale}`
  );
  const locale = matchedLocale ?? getLocale(request);

  // Seamless Lulu AI dashboard launch: redirect any entry URL carrying OIDC launch
  // context straight into the OIDC start route without showing the login screen.
  const isOidcRoute =
    pathname.startsWith(`/${locale}/auth/oidc`) || pathname.startsWith("/auth/oidc");
  const oidcLaunch = !isOidcRoute ? extractOidcLaunchParams(searchParams) : null;
  if (oidcLaunch) {
    const startUrl = request.nextUrl.clone();
    startUrl.pathname = `/${locale}/auth/oidc/start`;
    startUrl.search = "";
    startUrl.searchParams.set("organization_id", oidcLaunch.organizationId);
    startUrl.searchParams.set("bundle_id", oidcLaunch.bundleId);
    startUrl.searchParams.set("client_id", oidcLaunch.clientId);
    if (matchedLocale && pathname.startsWith(`/${matchedLocale}/dashboard`)) {
      startUrl.searchParams.set("return_to", pathname);
    }
    return NextResponse.redirect(startUrl);
  }

  if (matchedLocale) {
    // UI preview: no login, straight to the dashboard (see lib/api/preview.ts).
    if (PREVIEW_MODE) {
      const oidcLaunchRoute = pathname.startsWith(`/${matchedLocale}/auth/oidc`);
      if (!oidcLaunchRoute && (pathname.startsWith(`/${matchedLocale}/auth`) || pathname === `/${matchedLocale}`)) {
        const url = request.nextUrl.clone();
        url.pathname = `/${matchedLocale}/dashboard`;
        url.search = "";
        return NextResponse.redirect(url);
      }
      return NextResponse.next();
    }
    if (pathname === `/${matchedLocale}` && request.cookies.get(RT_COOKIE)?.value) {
      const dashboardUrl = request.nextUrl.clone();
      dashboardUrl.pathname = `/${matchedLocale}/dashboard`;
      dashboardUrl.search = "";
      return NextResponse.redirect(dashboardUrl);
    }
    if (pathname.startsWith(`/${matchedLocale}/dashboard`)) {
      return guardDashboard(request, matchedLocale);
    }
    return NextResponse.next();
  }

  // Redirect if there is no locale prefix
  request.nextUrl.pathname = `/${locale}${pathname === "/" ? "" : pathname}`;

  return NextResponse.redirect(request.nextUrl);
}

export const config = {
  matcher: [
    // Skip all internal paths (_next, api, static files with extensions like .png, .ico, etc.)
    "/((?!_next|api|favicon\\.ico|.*\\..*).*)",
  ],
};
