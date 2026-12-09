"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest, startGlobalLogout, startLogin } from "@/lib/api";

type SessionResponse = {
  authenticated: boolean;
  user?: { id: string; email: string | null; name: string | null };
  session?: { id: string; expires_at: number; central_sid: string };
};

type JsonResult = Record<string, unknown> | string | null;

export default function HomePage() {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [result, setResult] = useState<JsonResult>(null);
  const [message, setMessage] = useState("Checking local test-app session...");
  const [busy, setBusy] = useState(false);

  const checkSession = useCallback(async (redirectIfUnauthenticated = false) => {
    setBusy(true);
    try {
      const data = await apiRequest<SessionResponse>("/auth/me");
      setSession(data);
      if (data.authenticated) {
        setMessage("You have a local Lulu test-app session.");
      } else {
        setMessage("Your test-app session is missing or expired.");
        if (redirectIfUnauthenticated) {
          setMessage("Your test-app session has expired. Redirecting through Lulu sign-in...");
          startLogin();
        }
      }
    } catch (error) {
      setSession({ authenticated: false });
      setMessage(error instanceof Error ? error.message : "Could not check session.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const expiresAt = session?.authenticated ? session.session?.expires_at : undefined;
    if (!expiresAt) return;

    // Start a new OIDC authorization round trip at the local test-session expiry,
    // even when the user leaves this tab open without making another API call.
    const delayMs = Math.max(0, expiresAt * 1000 - Date.now());
    const timerId = window.setTimeout(() => startLogin(), delayMs);
    return () => window.clearTimeout(timerId);
  }, [session]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth_error");

    // Keep an OIDC callback error visible rather than creating an automatic
    // redirect loop. The user can retry with the sign-in button.
    if (authError) {
      setMessage(`Login error: ${authError}`);
      void checkSession(false);
      return;
    }

    if (params.get("login") === "success") {
      setMessage("OIDC login completed and a local session was created.");
    }
    void checkSession(true);
  }, [checkSession]);

  async function callProtectedApi() {
    setBusy(true);
    setResult(null);
    try {
      const data = await apiRequest<Record<string, unknown>>("/api/protected");
      setResult(data);
      setMessage("Protected endpoint succeeded.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Protected endpoint failed.");
      // apiRequest starts the OIDC login redirect automatically on HTTP 401.
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    setBusy(true);
    setMessage("Signing out from all central Lulu sessions...");
    // This performs a top-level browser POST through the test backend. The
    // backend returns an auto-submitting form to the mother's global logout
    // endpoint, so the browser sends the central HttpOnly SSO cookie there.
    startGlobalLogout();
  }

  return (
    <main>
      <div className="panel">
        <p className="muted">OIDC relying-party demonstration</p>
        <h1>Lulu OIDC Test App</h1>
        <p className="muted">
          Next.js is the UI. FastAPI performs Authorization Code + PKCE, validates the central ID token,
          and creates a separate local session.
        </p>

        <div className="actions">
          <button onClick={startLogin}>Sign in with Lulu</button>
          <button className="secondary" onClick={() => void checkSession(true)} disabled={busy}>Check session</button>
          <button className="secondary" onClick={() => void callProtectedApi()} disabled={busy}>Call protected API</button>
          <button className="secondary" onClick={() => void logout()} disabled={busy}>Sign out everywhere</button>
        </div>

        <div className="status">{busy ? "Working... " : ""}{message}</div>

        <h2>Local session</h2>
        <pre>{JSON.stringify(session, null, 2)}</pre>

        <h2>Last API response</h2>
        <pre>{JSON.stringify(result, null, 2)}</pre>

        <p className="muted">
          Sign out everywhere revokes the central Lulu SSO sessions and refresh tokens. The mother backend
          notifies this test application and the other registered applications through backchannel logout.
        </p>
      </div>
    </main>
  );
}
