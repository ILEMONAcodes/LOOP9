import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const params = new URL(req.url).searchParams;
  return respond(() =>
    apiFetch(`/chat/rooms/${id}/messages`, {
      query: { limit: params.get("limit") ?? 50, beforeSeq: params.get("beforeSeq") },
    }),
  );
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const { clientMessageId, body, attachmentIds } = (await req.json()) as {
    clientMessageId: string;
    body: string;
    attachmentIds?: string[];
  };
  return respond(
    () =>
      apiFetch(`/chat/rooms/${id}/messages`, {
        method: "POST",
        body: { clientMessageId, body, ...(attachmentIds?.length ? { attachmentIds } : {}) },
      }),
    201,
  );
}
