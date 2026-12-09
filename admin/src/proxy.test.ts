import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";
import { RT_COOKIE } from "./lib/api/tokens";

describe("admin proxy OIDC launch routing", () => {
  it("redirects root URL with Lulu OIDC launch params directly to /{locale}/auth/oidc/start", async () => {
    const req = new NextRequest(
      "https://timetracking-test-rwme.vercel.app/?organization_id=aa66fc92-5fc3-4df8-8afe-77c2d2eaf912&bundle_id=5&client_id=employee-system",
      { headers: { "accept-language": "en-US,en;q=0.9" } },
    );

    const res = await proxy(req);
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.pathname).toBe("/en/auth/oidc/start");
    expect(location.searchParams.get("organization_id")).toBe("aa66fc92-5fc3-4df8-8afe-77c2d2eaf912");
    expect(location.searchParams.get("bundle_id")).toBe("5");
    expect(location.searchParams.get("client_id")).toBe("employee-system");
  });

  it("still initiates OIDC launch even when an existing session cookie is present", async () => {
    const req = new NextRequest(
      "https://timetracking-test-rwme.vercel.app/de?organization_id=org-2&bundle_id=5&client_id=employee-system",
      { headers: { cookie: `${RT_COOKIE}=existing-refresh-token` } },
    );

    const res = await proxy(req);
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.pathname).toBe("/de/auth/oidc/start");
    expect(location.searchParams.get("organization_id")).toBe("org-2");
    expect(location.searchParams.get("bundle_id")).toBe("5");
    expect(location.searchParams.get("client_id")).toBe("employee-system");
  });

  it("redirects root URL without OIDC params to /{locale}", async () => {
    const req = new NextRequest("https://timetracking-test-rwme.vercel.app/", {
      headers: { "accept-language": "de-DE,de;q=0.9" },
    });

    const res = await proxy(req);
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.pathname).toBe("/de");
  });

  it("redirects authenticated /{locale} root directly to /{locale}/dashboard", async () => {
    const req = new NextRequest("https://timetracking-test-rwme.vercel.app/de", {
      headers: { cookie: `${RT_COOKIE}=existing-refresh-token` },
    });

    const res = await proxy(req);
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.pathname).toBe("/de/dashboard");
  });
});
