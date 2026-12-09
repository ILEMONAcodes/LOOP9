import { NextRequest } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { JobTitleRow } from "@/lib/api/types";

export function GET() {
  return respond(() => apiFetch<JobTitleRow[]>("/admin/job-titles"));
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  return respond(() => apiFetch<JobTitleRow>("/admin/job-titles", { method: "POST", body }), 201);
}
