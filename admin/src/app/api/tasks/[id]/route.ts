import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { TaskRow } from "@/lib/api/types";

/** Full task (checklist + events) plus its photo attachments, fetched when a task is selected. */
export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { id } = await ctx.params;
    const [task, media] = await Promise.all([
      apiFetch<TaskRow>(`/tasks/${id}`),
      apiFetch<{ id: string; url?: string; created_at: string; uploader_id: string; content_type: string }[]>(
        `/media/task/${id}`,
      ).catch(() => []),
    ]);
    return { task, media };
  });
}
