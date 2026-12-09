import "server-only";
import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api/errors";

/** Wraps a Route Handler body so backend errors become `{code,message}` JSON with the same status. */
export async function respond<T>(fn: () => Promise<T>, status = 200): Promise<NextResponse> {
  try {
    const data = await fn();
    if (data === undefined) return new NextResponse(null, { status: 204 });
    return NextResponse.json(data, { status });
  } catch (e) {
    if (e instanceof ApiError) {
      return NextResponse.json({ code: e.code, message: e.message }, { status: e.status });
    }
    console.error("[api route]", e);
    return NextResponse.json({ code: "UNKNOWN" }, { status: 500 });
  }
}
