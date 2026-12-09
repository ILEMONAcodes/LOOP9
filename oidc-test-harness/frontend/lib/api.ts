const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL;

function currentFrontendLocation(): string {
  if (typeof window === "undefined") return "/";
  return `${window.location.pathname}${window.location.search}${window.location.hash}` || "/";
}

type LaunchContext = { organizationId: string; bundleId: string; clientId: string };
const LAUNCH_CONTEXT_KEY = "oidc_launch_context_v1";

function currentLaunchContext(): LaunchContext | null {
  if (typeof window === "undefined") return null;

  const params = new URLSearchParams(window.location.search);
  const organizationId = (params.get("organization_id") ?? "").trim();
  const bundleId = (params.get("bundle_id") ?? "").trim();
  const clientId = (params.get("client_id") ?? "").trim();
  if (organizationId && /^\d+$/.test(bundleId) && Number(bundleId) > 0 && clientId) {
    const context = { organizationId, bundleId, clientId };
    try {
      // sessionStorage is tab-scoped: two localhost bundle launches can retain
      // different contexts even though they share the same frontend origin.
      window.sessionStorage.setItem(LAUNCH_CONTEXT_KEY, JSON.stringify(context));
    } catch {
      // Continue using the URL context when browser storage is unavailable.
    }
    return context;
  }

  try {
    const stored = window.sessionStorage.getItem(LAUNCH_CONTEXT_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as Partial<LaunchContext>;
    if (
      typeof parsed.organizationId === "string" && parsed.organizationId &&
      typeof parsed.bundleId === "string" && /^\d+$/.test(parsed.bundleId) && Number(parsed.bundleId) > 0 &&
      typeof parsed.clientId === "string" && parsed.clientId
    ) {
      return {
        organizationId: parsed.organizationId,
        bundleId: parsed.bundleId,
        clientId: parsed.clientId,
      };
    }
  } catch {
    // Ignore malformed or inaccessible per-tab storage.
  }
  return null;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!API_BASE) {
    throw new Error("NEXT_PUBLIC_API_BASE_URL is not configured.");
  }

  const launchContext = currentLaunchContext();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (launchContext) {
    headers.set("X-Organization-ID", launchContext.organizationId);
    headers.set("X-Bundle-ID", launchContext.bundleId);
    headers.set("X-OIDC-Client-ID", launchContext.clientId);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers,
    cache: "no-store",
  });

  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    // A protected API reporting an expired/revoked local session starts a fresh
    // OIDC round trip. The current frontend route is carried through the callback.
    if (response.status === 401 && typeof window !== "undefined") {
      startLogin();
    }

    const message = typeof payload === "object" && payload && "detail" in payload
      ? String((payload as { detail: unknown }).detail)
      : `Request failed with HTTP ${response.status}`;
    throw new Error(message);
  }

  return payload as T;
}

export function startLogin(): void {
  if (typeof window === "undefined" || !API_BASE) return;
  const launchContext = currentLaunchContext();
  if (!launchContext) {
    window.alert("This module must be launched from the marketplace with a selected organization.");
    return;
  }

  const params = new URLSearchParams({
    return_to: currentFrontendLocation(),
    organization_id: launchContext.organizationId,
    bundle_id: launchContext.bundleId,
    client_id: launchContext.clientId,
  });
  window.location.assign(`${API_BASE}/auth/login?${params.toString()}`);
}

export { API_BASE };


/**
 * Submit a top-level browser POST directly to the central IdP.
 * This sends the mother's HttpOnly SSO cookie to localhost:8000 and avoids
 * navigating through the test application's /auth/logout endpoint.
 */
export function startGlobalLogout(): void {
  if (typeof window === "undefined") return;

  const issuer = process.env.NEXT_PUBLIC_OIDC_ISSUER?.trim().replace(/\/+$/, "");
  if (!issuer) {
    console.error("NEXT_PUBLIC_OIDC_ISSUER is not configured; cannot start central logout.");
    window.alert("Central logout is not configured. Set NEXT_PUBLIC_OIDC_ISSUER in the test frontend environment.");
    return;
  }

  let issuerUrl: URL;
  try {
    issuerUrl = new URL(issuer);
  } catch {
    console.error("NEXT_PUBLIC_OIDC_ISSUER must be an absolute HTTP(S) URL.");
    window.alert("Central logout URL is invalid. Check NEXT_PUBLIC_OIDC_ISSUER.");
    return;
  }
  if (!(issuerUrl.protocol === "http:" || issuerUrl.protocol === "https:")) {
    window.alert("Central logout URL must use HTTP or HTTPS.");
    return;
  }

  const form = document.createElement("form");
  form.method = "POST";
  form.action = `${issuerUrl.origin}/oauth/sessions/revoke-all`;
  form.style.display = "none";
  document.body.appendChild(form);
  form.submit();
}
