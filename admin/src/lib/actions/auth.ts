"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { Me } from "@/lib/api/types";
import type { Tokens } from "@/lib/api/tokens";
import { clearTokens, readTokens, storeTokens } from "@/lib/session";

export async function loginAction(email: string, password: string): Promise<ActionResult> {
  try {
    const tokens = await apiFetch<Tokens>("/auth/login", {
      method: "POST",
      body: { email: email.trim(), password },
      anonymous: true,
    });
    await storeTokens(tokens);

    const me = await apiFetch<Me>("/auth/me");
    if (me.role !== "owner" && me.role !== "manager") {
      await apiFetch("/auth/logout", {
        method: "POST",
        body: { refreshToken: tokens.refreshToken },
        anonymous: true,
      }).catch(() => undefined);
      await clearTokens();
      return { ok: false, code: "AUTH_NOT_ADMIN" };
    }
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function logoutAction(): Promise<ActionResult> {
  const { rt } = await readTokens();
  if (rt) {
    await apiFetch("/auth/logout", {
      method: "POST",
      body: { refreshToken: rt },
      anonymous: true,
    }).catch(() => undefined);
  }
  await clearTokens();
  return { ok: true, data: undefined };
}

export async function requestPasswordResetAction(
  email: string,
): Promise<ActionResult<{ resetToken?: string }>> {
  try {
    const res = await apiFetch<{ message: string; resetToken?: string }>(
      "/auth/password/reset-request",
      { method: "POST", body: { email: email.trim() }, anonymous: true },
    );
    return { ok: true, data: { resetToken: res.resetToken } };
  } catch (e) {
    return actionError(e);
  }
}

export async function confirmPasswordResetAction(
  token: string,
  newPassword: string,
): Promise<ActionResult> {
  try {
    await apiFetch("/auth/password/reset-confirm", {
      method: "POST",
      body: { token: token.trim(), newPassword },
      anonymous: true,
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function changePasswordAction(
  currentPassword: string,
  newPassword: string,
): Promise<ActionResult> {
  try {
    await apiFetch("/auth/password/change", {
      method: "POST",
      body: { currentPassword, newPassword },
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
