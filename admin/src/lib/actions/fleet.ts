"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { ClientRow, VehicleAssignment, VehicleRow } from "@/lib/api/types";

/** Owner only. */
export async function saveVehicleAction(
  id: string | null,
  input: { plate: string; label: string },
): Promise<ActionResult<VehicleRow>> {
  try {
    const body = { plate: input.plate.trim(), label: input.label.trim() || null };
    const vehicle = await apiFetch<VehicleRow>(id ? `/vehicles/${id}` : "/vehicles", {
      method: id ? "PATCH" : "POST",
      body,
    });
    return { ok: true, data: vehicle };
  } catch (e) {
    return actionError(e);
  }
}

/** Owner only. */
export async function deleteVehicleAction(id: string): Promise<ActionResult> {
  try {
    await apiFetch(`/vehicles/${id}`, { method: "DELETE" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function assignVehicleAction(
  vehicleId: string,
  input: { userId: string; validFrom: string; validTo: string },
): Promise<ActionResult<VehicleAssignment>> {
  try {
    const assignment = await apiFetch<VehicleAssignment>(`/vehicles/${vehicleId}/assignments`, {
      method: "POST",
      body: { userId: input.userId, validFrom: input.validFrom, validTo: input.validTo || null },
    });
    return { ok: true, data: assignment };
  } catch (e) {
    return actionError(e);
  }
}

export async function endVehicleAssignmentAction(
  vehicleId: string,
  assignmentId: string,
  validTo: string,
): Promise<ActionResult> {
  try {
    await apiFetch(`/vehicles/${vehicleId}/assignments/${assignmentId}/end`, {
      method: "POST",
      body: { validTo },
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function updateClientAction(
  id: string,
  input: { name: string; externalRef: string },
): Promise<ActionResult<ClientRow>> {
  try {
    const client = await apiFetch<ClientRow>(`/clients/${id}`, {
      method: "PATCH",
      body: { name: input.name.trim(), externalRef: input.externalRef.trim() || null },
    });
    return { ok: true, data: client };
  } catch (e) {
    return actionError(e);
  }
}

export async function deleteClientAction(id: string): Promise<ActionResult> {
  try {
    await apiFetch(`/clients/${id}`, { method: "DELETE" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
