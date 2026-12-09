import { connection } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { NotificationRow, Page } from "@/lib/api/types";

export async function GET(req: Request) {
  await connection();
  return respond(() => {
    const params = new URL(req.url).searchParams;
    return apiFetch<Page<NotificationRow>>("/notifications", {
      query: {
        limit: params.get("limit") ?? 30,
        cursor: params.get("cursor"),
        unreadOnly: params.get("unreadOnly") === "true" ? true : undefined,
      },
    });
  });
}
