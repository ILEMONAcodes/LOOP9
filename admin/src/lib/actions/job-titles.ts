"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { JobTitleRow } from "@/lib/api/types";

export async function createJobTitleAction(name: string): Promise<ActionResult<JobTitleRow>> {
  try {
    const row = await apiFetch<JobTitleRow>("/admin/job-titles", {
      method: "POST",
      body: { name: name.trim() },
    });
    return { ok: true, data: row };
  } catch (e) {
    return actionError(e);
  }
}

export async function updateJobTitleAction(id: string, name: string): Promise<ActionResult<JobTitleRow>> {
  try {
    const row = await apiFetch<JobTitleRow>(`/admin/job-titles/${id}`, {
      method: "PATCH",
      body: { name: name.trim() },
    });
    return { ok: true, data: row };
  } catch (e) {
    return actionError(e);
  }
}

export async function deleteJobTitleAction(id: string): Promise<ActionResult> {
  try {
    await apiFetch(`/admin/job-titles/${id}`, { method: "DELETE" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
