import "server-only";
import { apiFetch } from "@/lib/api/server";
import type { PresenceRow, UserRow } from "@/lib/api/types";

export function listUsers() {
  return apiFetch<UserRow[]>("/users");
}

export function getUser(id: string) {
  return apiFetch<UserRow>(`/users/${id}`);
}

export function listPresence() {
  return apiFetch<PresenceRow[]>("/presence");
}

/** Employees = technicians; owners/managers are the dashboard users themselves. */
export const isEmployee = (u: UserRow) => u.role === "technician";
