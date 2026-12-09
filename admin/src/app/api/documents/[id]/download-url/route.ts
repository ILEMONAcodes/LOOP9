import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return respond(() => apiFetch<{ url: string }>(`/documents/${id}/download-url`));
}
