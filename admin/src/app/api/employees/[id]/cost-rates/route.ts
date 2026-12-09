import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { CostRate } from "@/lib/api/types";

/** Owner only (the backend answers 403 for managers). */
export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { id } = await ctx.params;
    return apiFetch<CostRate[]>(`/users/${id}/cost-rates`);
  });
}
