import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { ClientRow } from "@/lib/api/types";

export function GET() {
  return respond(() => apiFetch<ClientRow[]>("/clients"));
}
