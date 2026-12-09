"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type {
  ClientRow,
  ProjectAssignmentRow,
  ProjectRow,
  ProjectScheduleRowApi,
  ProjectStatus,
  ProjectWorkType,
} from "@/lib/api/types";

export interface ProjectInput {
  name: string;
  code: string;
  clientId: string | null;
  address: string;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  status: ProjectStatus;
  accessInstructions: string;
  /** Screenshot-218 fields (§6) — persisted since the integrations backend work. */
  workType?: ProjectWorkType | null;
  unit?: string | null;
  pricePer?: number | null;
  eurPerHour?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  reminderDate?: string | null;
  timecalculation?: boolean;
  schedule?: ProjectScheduleRowApi[];
}

/** Screenshot-218 fields are only sent when at least one of them is set, so legacy callers stay intact. */
function hasWorkTypeFields(input: ProjectInput): boolean {
  return (
    input.workType !== undefined ||
    input.unit !== undefined ||
    input.pricePer !== undefined ||
    input.eurPerHour !== undefined ||
    input.startDate !== undefined ||
    input.endDate !== undefined ||
    input.reminderDate !== undefined ||
    input.timecalculation !== undefined ||
    input.schedule !== undefined
  );
}

function toBody(input: ProjectInput) {
  const base = {
    name: input.name.trim(),
    code: input.code.trim(),
    clientId: input.clientId || null,
    address: input.address.trim() || null,
    latitude: input.latitude,
    longitude: input.longitude,
    geofenceRadiusM: input.geofenceRadiusM,
    status: input.status,
    accessInstructions: input.accessInstructions.trim() || null,
  };
  if (!hasWorkTypeFields(input)) return base;
  return {
    ...base,
    workType: input.workType || null,
    unit: input.unit?.trim() || null,
    pricePer: input.pricePer === undefined ? null : input.pricePer,
    eurPerHour: input.eurPerHour === undefined ? null : input.eurPerHour,
    startDate: input.startDate || null,
    endDate: input.endDate || null,
    reminderDate: input.reminderDate || null,
    timecalculation: input.timecalculation ?? false,
    // Replace-all semantics: empty array (when no time windows remain) clears the schedule.
    schedule: input.schedule ?? [],
  };
}

export async function createProjectAction(input: ProjectInput): Promise<ActionResult<ProjectRow>> {
  try {
    const project = await apiFetch<ProjectRow>("/projects", { method: "POST", body: toBody(input) });
    return { ok: true, data: project };
  } catch (e) {
    return actionError(e);
  }
}

export async function updateProjectAction(id: string, input: ProjectInput): Promise<ActionResult<ProjectRow>> {
  try {
    const project = await apiFetch<ProjectRow>(`/projects/${id}`, { method: "PATCH", body: toBody(input) });
    return { ok: true, data: project };
  } catch (e) {
    return actionError(e);
  }
}

/** GET /projects/:id — single project for the QR-confirmation screen. */
export async function getProjectAction(id: string): Promise<ActionResult<ProjectRow>> {
  try {
    return { ok: true, data: await apiFetch<ProjectRow>(`/projects/${id}`) };
  } catch (e) {
    return actionError(e);
  }
}

/** GET /projects/:id/assignments — current + former employees of a project (§6E). */
export async function listProjectAssignmentsAction(projectId: string): Promise<ActionResult<ProjectAssignmentRow[]>> {
  try {
    const rows = await apiFetch<ProjectAssignmentRow[]>(`/projects/${projectId}/assignments`);
    return { ok: true, data: rows };
  } catch (e) {
    return actionError(e);
  }
}

export async function createProjectAssignmentAction(
  projectId: string,
  input: { userId: string; from: string; to?: string | null }
): Promise<ActionResult<ProjectAssignmentRow>> {
  try {
    const row = await apiFetch<ProjectAssignmentRow>(`/projects/${projectId}/assignments`, {
      method: "POST",
      body: input,
    });
    return { ok: true, data: row };
  } catch (e) {
    return actionError(e);
  }
}

export async function updateProjectAssignmentAction(
  projectId: string,
  assignmentId: string,
  input: { to?: string | null; status?: "active" | "ended" }
): Promise<ActionResult<ProjectAssignmentRow>> {
  try {
    const row = await apiFetch<ProjectAssignmentRow>(`/projects/${projectId}/assignments/${assignmentId}`, {
      method: "PATCH",
      body: input,
    });
    return { ok: true, data: row };
  } catch (e) {
    return actionError(e);
  }
}

export async function deleteProjectAction(id: string): Promise<ActionResult> {
  try {
    await apiFetch(`/projects/${id}`, { method: "DELETE" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function createClientAction(name: string, externalRef?: string): Promise<ActionResult<ClientRow>> {
  try {
    const client = await apiFetch<ClientRow>("/clients", {
      method: "POST",
      body: { name: name.trim(), ...(externalRef?.trim() ? { externalRef: externalRef.trim() } : {}) },
    });
    return { ok: true, data: client };
  } catch (e) {
    return actionError(e);
  }
}
