import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { VehicleAssignment } from "@/lib/api/types";

export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { id } = await ctx.params;
    return apiFetch<VehicleAssignment[]>(`/vehicles/${id}/assignments`);
  });
}
