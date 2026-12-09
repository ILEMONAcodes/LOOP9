"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";

export async function markNotificationReadAction(id: string): Promise<ActionResult> {
  try {
    await apiFetch(`/notifications/${id}/read`, { method: "POST" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function markAllNotificationsReadAction(): Promise<ActionResult> {
  try {
    await apiFetch("/notifications/read-all", { method: "POST" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
