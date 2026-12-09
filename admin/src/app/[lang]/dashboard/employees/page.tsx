import { apiFetchOrLogin } from "@/lib/api/server";
import type { PresenceRow, UserRow } from "@/lib/api/types";
import { EmployeesView, type Filter } from "./EmployeesView";

const FILTERS: Filter[] = ["all", "approval", "unverified", "active", "deactivated"];

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const [users, presence, { filter }] = await Promise.all([
    apiFetchOrLogin<UserRow[]>("/users"),
    apiFetchOrLogin<PresenceRow[]>("/presence"),
    searchParams,
  ]);

  return (
    <EmployeesView
      users={users.filter((u) => u.role === "technician")}
      presence={presence}
      initialFilter={FILTERS.find((f) => f === filter) ?? "all"}
    />
  );
}
