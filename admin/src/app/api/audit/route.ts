import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { AuditEntry } from "@/lib/api/types";

export function GET(req: Request) {
  return respond(() => {
    const params = new URL(req.url).searchParams;
    return apiFetch<{ data: AuditEntry[]; meta: { limit: number; nextCursor: string | null } }>("/audit-log", {
      query: {
        limit: params.get("limit") ?? 50,
        cursor: params.get("cursor"),
        action: params.get("action"),
        entityType: params.get("entityType"),
      },
    });
  });
}
