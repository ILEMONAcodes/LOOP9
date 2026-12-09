"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { LeaveBalance } from "@/lib/api/types";

/** Owner only. Positive `days` grants, negative deducts; recorded in the leave ledger. */
export async function adjustLeaveBalanceAction(
  userId: string,
  input: { type: LeaveBalance["type"]; year: number; days: number; note: string },
): Promise<ActionResult<LeaveBalance>> {
  try {
    const balance = await apiFetch<LeaveBalance>(`/users/${userId}/leave-balances/adjustments`, {
      method: "POST",
      body: { type: input.type, year: input.year, days: input.days, note: input.note.trim() },
    });
    return { ok: true, data: balance };
  } catch (e) {
    return actionError(e);
  }
}

export async function decideLeaveAction(
  id: string,
  decision: "approve" | "reject",
  note?: string,
): Promise<ActionResult> {
  try {
    await apiFetch(`/leave/requests/${id}/${decision}`, {
      method: "POST",
      body: note?.trim() ? { decisionNote: note.trim() } : {},
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
