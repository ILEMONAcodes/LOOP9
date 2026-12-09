import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { ActivityPage } from "@/lib/api/types";

/** GET /api/activity → backend GET /activity-log (owner/manager). */
export function GET(req: Request) {
  return respond(() => {
    const params = new URL(req.url).searchParams;
    return apiFetch<ActivityPage>("/activity-log", {
      query: {
        limit: params.get("limit") ?? 50,
        cursor: params.get("cursor"),
        kind: params.get("kind"),
      },
    });
  });
}
