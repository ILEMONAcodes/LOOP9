import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";

export function GET() {
  return respond(() => apiFetch("/chat/directory"));
}
