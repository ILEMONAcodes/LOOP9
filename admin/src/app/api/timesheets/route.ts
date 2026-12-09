import { connection } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { TimesheetRow } from "@/lib/api/types";

export async function GET() {
  await connection();
  return respond(() => apiFetch<TimesheetRow[]>("/timesheets"));
}
