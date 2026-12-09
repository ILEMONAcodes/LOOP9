"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";

/** Manager/owner sign-off of a timesheet the employee already confirmed. */
export async function finalizeTimesheetAction(id: string): Promise<ActionResult> {
  try {
    await apiFetch(`/timesheets/${id}/finalize`, { method: "POST" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function resolveSyncConflictAction(
  id: string,
  status: "resolved" | "dismissed",
  note: string,
): Promise<ActionResult> {
  try {
    await apiFetch(`/sync/conflicts/${id}/resolve`, {
      method: "POST",
      body: { status, ...(note.trim() ? { note: note.trim() } : {}) },
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
