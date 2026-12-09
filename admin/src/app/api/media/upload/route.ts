import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import { ApiError } from "@/lib/api/errors";

interface UploadUrl {
  id: string;
  uploadUrl: string;
}

/**
 * Server-side upload: request a presigned URL, PUT the bytes to storage and confirm.
 * Doing this on the server avoids having to configure bucket CORS for the admin origin.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  const scope = String(form.get("scope") ?? "chat");
  const roomId = form.get("roomId");
  const taskId = form.get("taskId");

  if (!(file instanceof File)) {
    return NextResponse.json({ code: "VALIDATION" }, { status: 400 });
  }

  return respond(async () => {
    const target = await apiFetch<UploadUrl>("/media/upload-url", {
      method: "POST",
      body: {
        scope,
        contentType: file.type,
        sizeBytes: file.size,
        ...(roomId ? { roomId: String(roomId) } : {}),
        ...(taskId ? { taskId: String(taskId) } : {}),
      },
    });

    const put = await fetch(target.uploadUrl, {
      method: "PUT",
      headers: { "content-type": file.type },
      body: await file.arrayBuffer(),
    });
    if (!put.ok) throw new ApiError(502, "MEDIA_UPLOAD_FAILED");

    return apiFetch<{ id: string; url?: string }>(`/media/${target.id}/confirm`, { method: "POST" });
  });
}
