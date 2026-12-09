"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { ExportJob } from "@/lib/api/types";

export async function adjustTimeEntryAction(input: {
  entryId: string;
  startedAt: string;
  endedAt: string | null;
  reason: string;
}): Promise<ActionResult> {
  try {
    await apiFetch("/time/corrections", {
      method: "POST",
      body: {
        operation: "adjust_times",
        entryId: input.entryId,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        reason: input.reason.trim(),
      },
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function voidTimeEntryAction(entryId: string, reason: string): Promise<ActionResult> {
  try {
    await apiFetch("/time/corrections", {
      method: "POST",
      body: { operation: "void", entryId, reason: reason.trim() },
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

/** Adds a forgotten segment (work/travel) to an existing shift. */
export async function insertTimeSegmentAction(input: {
  shiftId: string;
  type: "work" | "travel";
  projectId: string | null;
  startedAt: string;
  endedAt: string;
  reason: string;
}): Promise<ActionResult> {
  try {
    await apiFetch("/time/corrections", {
      method: "POST",
      body: {
        operation: "insert_segment",
        shiftId: input.shiftId,
        type: input.type,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        reason: input.reason.trim(),
      },
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

/** Starts a timesheet PDF export for one employee and month (YYYY-MM). */
export async function startTimesheetExportAction(
  userId: string,
  month: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const [y, m] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const res = await apiFetch<{ id: string }>("/exports", {
      method: "POST",
      body: {
        type: "timesheet_pdf",
        periodStart: `${month}-01`,
        periodEnd: `${month}-${String(last).padStart(2, "0")}`,
        userId,
      },
    });
    return { ok: true, data: { id: res.id } };
  } catch (e) {
    return actionError(e);
  }
}

export async function startExportAction(input: {
  type: ExportJob["type"];
  periodStart: string;
  periodEnd: string;
}): Promise<ActionResult<{ id: string }>> {
  try {
    const res = await apiFetch<{ id: string }>("/exports", { method: "POST", body: input });
    return { ok: true, data: { id: res.id } };
  } catch (e) {
    return actionError(e);
  }
}
