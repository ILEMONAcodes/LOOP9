import { NextRequest } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { JobTitleRow } from "@/lib/api/types";

export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const body = await req.json();
  return respond(() => apiFetch<JobTitleRow>(`/admin/job-titles/${id}`, { method: "PATCH", body }));
}

export async function DELETE(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return respond(() => apiFetch(`/admin/job-titles/${id}`, { method: "DELETE" }));
}
