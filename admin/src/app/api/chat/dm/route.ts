import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";

export async function POST(req: Request) {
  const { targetUserId, projectId } = (await req.json()) as {
    targetUserId: string;
    projectId?: string;
  };
  return respond(() =>
    apiFetch("/chat/dm", {
      method: "POST",
      body: { targetUserId, ...(projectId ? { projectId } : {}) },
    }),
  );
}
