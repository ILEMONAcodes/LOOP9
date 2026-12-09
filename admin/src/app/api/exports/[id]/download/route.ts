import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";

/** Resolves the short-lived signed URL and sends the browser straight to it. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const wantsJson = new URL(req.url).searchParams.get("format") === "json";

  if (wantsJson) {
    return respond(() => apiFetch<{ url: string; expiresIn: number }>(`/exports/${id}/download-url`));
  }

  try {
    const { url } = await apiFetch<{ url: string }>(`/exports/${id}/download-url`);
    return NextResponse.redirect(url);
  } catch {
    return NextResponse.json({ code: "EXPORT_FILE_NOT_FOUND" }, { status: 404 });
  }
}
