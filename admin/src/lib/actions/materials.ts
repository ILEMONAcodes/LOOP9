"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { MaterialConsumption, MaterialRow } from "@/lib/api/types";

export interface MaterialInput {
  sku: string;
  name: string;
  category: string;
  unit: string;
  unitPrice: number | null;
}

function toBody(input: MaterialInput) {
  return {
    sku: input.sku.trim(),
    name: input.name.trim(),
    category: input.category.trim(),
    unit: input.unit.trim(),
    unitPrice: input.unitPrice,
  };
}

export async function createMaterialAction(
  input: MaterialInput & { availableQuantity: number },
): Promise<ActionResult<MaterialRow>> {
  try {
    const material = await apiFetch<MaterialRow>("/materials", {
      method: "POST",
      body: { ...toBody(input), availableQuantity: input.availableQuantity },
    });
    return { ok: true, data: material };
  } catch (e) {
    return actionError(e);
  }
}

/** `version` guards against overwriting someone else's edit (VERSION_CONFLICT). */
export async function updateMaterialAction(
  id: string,
  version: number,
  input: MaterialInput,
): Promise<ActionResult<MaterialRow>> {
  try {
    const material = await apiFetch<MaterialRow>(`/materials/${id}`, {
      method: "PATCH",
      body: { ...toBody(input), version },
    });
    return { ok: true, data: material };
  } catch (e) {
    return actionError(e);
  }
}

/** Positive `delta` restocks, negative corrects after a count. */
export async function adjustMaterialStockAction(
  id: string,
  delta: number,
  note: string,
): Promise<ActionResult<MaterialRow>> {
  try {
    const material = await apiFetch<MaterialRow>(`/materials/${id}/stock-adjustments`, {
      method: "POST",
      body: { delta, ...(note.trim() ? { note: note.trim() } : {}) },
    });
    return { ok: true, data: material };
  } catch (e) {
    return actionError(e);
  }
}

export async function setMaterialArchivedAction(id: string, archived: boolean): Promise<ActionResult> {
  try {
    await apiFetch(archived ? `/materials/${id}` : `/materials/${id}/restore`, {
      method: archived ? "DELETE" : "POST",
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

/** Screenshot 219, 2nd card button: everything a project's teams consumed (GET /materials/consumption?projectId=). */
export async function getProjectMaterialConsumptionAction(
  projectId: string,
): Promise<ActionResult<MaterialConsumption[]>> {
  try {
    const rows = await apiFetch<MaterialConsumption[]>("/materials/consumption", {
      query: { projectId },
    });
    return { ok: true, data: rows };
  } catch (e) {
    return actionError(e);
  }
}

export async function consumeMaterialAction(input: {
  materialId?: string;
  manualName?: string;
  unit?: string;
  quantity: number;
  projectId?: string;
  taskId?: string;
  note?: string;
}): Promise<ActionResult<MaterialConsumption>> {
  try {
    const res = await apiFetch<MaterialConsumption>("/materials/consumption", {
      method: "POST",
      body: input,
    });
    return { ok: true, data: res };
  } catch (e) {
    return actionError(e);
  }
}

