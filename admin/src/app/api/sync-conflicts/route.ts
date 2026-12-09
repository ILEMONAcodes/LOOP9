import { connection } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { SyncConflict } from "@/lib/api/types";

export async function GET(req: Request) {
  await connection();
  return respond(() => {
    const status = new URL(req.url).searchParams.get("status");
    return apiFetch<SyncConflict[]>("/sync/conflicts", { query: { status } });
  });
}
