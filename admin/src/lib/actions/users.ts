"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { CostRate, UserRow } from "@/lib/api/types";

/** GET /users/:id — the registered record the profile modal renders. */
export async function getEmployeeAction(id: string): Promise<ActionResult<UserRow>> {
  try {
    return { ok: true, data: await apiFetch<UserRow>(`/users/${id}`) };
  } catch (e) {
    return actionError(e);
  }
}

export interface CostRateInput {
  laborRatePerHour: number;
  travelRatePerHour: number;
  validFrom: string;
  validTo: string | null;
}

/** Owner only. Job-costing exports need a rate valid on every worked day (EXPORT_MISSING_RATE otherwise). */
export async function saveCostRateAction(
  userId: string,
  rateId: string | null,
  input: CostRateInput,
): Promise<ActionResult<CostRate>> {
  try {
    const rate = await apiFetch<CostRate>(
      rateId ? `/users/${userId}/cost-rates/${rateId}` : `/users/${userId}/cost-rates`,
      { method: rateId ? "PUT" : "POST", body: input },
    );
    return { ok: true, data: rate };
  } catch (e) {
    return actionError(e);
  }
}

export interface CreateUserInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
  personnelNumber?: string;
}

export async function createEmployeeAction(input: CreateUserInput): Promise<ActionResult<UserRow>> {
  try {
    const user = await apiFetch<UserRow>("/users", {
      method: "POST",
      body: {
        email: input.email.trim(),
        password: input.password,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        role: "technician",
        ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
        ...(input.personnelNumber?.trim() ? { personnelNumber: input.personnelNumber.trim() } : {}),
      },
    });
    return { ok: true, data: user };
  } catch (e) {
    return actionError(e);
  }
}

export interface UpdateUserInput {
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  personnelNumber?: string;
  dailyTargetMinutes?: number;
  weeklyTargetMinutes?: number;
  /** §7: admin-editable address line. */
  address?: string | null;
  driverLicense?: boolean | null;
  mobileEnabled?: boolean | null;
  locationVerification?: boolean | null;
}

export async function updateEmployeeAction(
  id: string,
  input: UpdateUserInput,
): Promise<ActionResult<UserRow>> {
  try {
    const body: Record<string, unknown> = {
      ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
      ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
      ...(input.personnelNumber !== undefined ? { personnelNumber: input.personnelNumber } : {}),
      ...(input.dailyTargetMinutes !== undefined ? { dailyTargetMinutes: input.dailyTargetMinutes } : {}),
      ...(input.weeklyTargetMinutes !== undefined ? { weeklyTargetMinutes: input.weeklyTargetMinutes } : {}),
      ...(input.phone !== undefined ? { phone: input.phone && input.phone.trim() ? input.phone.trim() : null } : {}),
      ...(input.address !== undefined ? { address: input.address !== null && input.address !== "" ? input.address : null } : {}),
      ...(input.driverLicense !== undefined ? { driverLicense: input.driverLicense } : {}),
      ...(input.mobileEnabled !== undefined ? { mobileEnabled: input.mobileEnabled } : {}),
      ...(input.locationVerification !== undefined ? { locationVerification: input.locationVerification } : {}),
    };
    const user = await apiFetch<UserRow>(`/users/${id}`, { method: "PATCH", body });
    return { ok: true, data: user };
  } catch (e) {
    return actionError(e);
  }
}

export async function approveEmployeeAction(id: string): Promise<ActionResult> {  try {
    await apiFetch(`/admin/users/${id}/approve`, { method: "POST" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function setEmployeeActiveAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    await apiFetch(`/users/${id}/${active ? "reactivate" : "deactivate"}`, { method: "POST" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
