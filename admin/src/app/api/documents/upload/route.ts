import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import { ApiError } from "@/lib/api/errors";

interface DocumentUploadUrlResponse {
  id: string;
  uploadUrl: string;
  storageKey: string;
}

/**
 * Server-side document upload: request presigned upload URL from backend,
 * PUT file bytes to storage, and confirm document creation.
 * Keeps storage credentials and tokens server-side.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  const folderId = form.get("folderId");

  if (!(file instanceof File)) {
    return NextResponse.json({ code: "VALIDATION", message: "File is required" }, { status: 400 });
  }

  return respond(async () => {
    const contentType = file.type || "application/octet-stream";
    const target = await apiFetch<DocumentUploadUrlResponse>("/documents/upload-url", {
      method: "POST",
      body: {
        name: file.name,
        contentType,
        sizeBytes: file.size,
        ...(folderId && String(folderId) !== "null" && String(folderId) !== "undefined"
          ? { folderId: String(folderId) }
          : {}),
      },
    });

    const putRes = await fetch(target.uploadUrl, {
      method: "PUT",
      headers: { "content-type": contentType },
      body: await file.arrayBuffer(),
    });
    if (!putRes.ok) {
      throw new ApiError(502, "DOCUMENT_UPLOAD_FAILED");
    }

    return apiFetch(`/documents/${target.id}/confirm`, { method: "POST" });
  });
}
