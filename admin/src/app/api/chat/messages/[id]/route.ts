import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return respond(() => apiFetch(`/chat/messages/${id}`, { method: "DELETE" }));
}
