import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { upToSeq } = (await req.json()) as { upToSeq: number };
  return respond(() => apiFetch(`/chat/rooms/${id}/read`, { method: "POST", body: { upToSeq } }));
}
