"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { TaskPriority, TaskRow, TaskStatus } from "@/lib/api/types";

async function wrap<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return actionError(e);
  }
}

export async function createTaskAction(input: {
  projectId: string;
  title: string;
  assigneeId?: string;
  priority?: TaskPriority;
}) {
  return wrap(() =>
    apiFetch<TaskRow>("/tasks", {
      method: "POST",
      body: {
        projectId: input.projectId,
        title: input.title.trim(),
        ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
      },
    }),
  );
}

export async function updateTaskAction(
  id: string,
  version: number,
  patch: { title?: string; description?: string; priority?: TaskPriority; dueDate?: string; accessInstructions?: string },
) {
  return wrap(() =>
    apiFetch<TaskRow>(`/tasks/${id}`, { method: "PATCH", body: { ...patch, expectedVersion: version } }),
  );
}

export async function assignTaskAction(id: string, version: number, assigneeId: string | null) {
  return wrap(() =>
    apiFetch<TaskRow>(`/tasks/${id}/assign`, { method: "POST", body: { assigneeId, expectedVersion: version } }),
  );
}

/** Moves a task along the allowed transitions; "open → done" needs to pass through "in_progress". */
export async function setTaskStatusAction(
  id: string,
  version: number,
  from: TaskStatus,
  to: TaskStatus,
) {
  return wrap(async () => {
    let current = version;
    if (from === "open" && to === "done") {
      const step = await apiFetch<TaskRow>(`/tasks/${id}/status`, {
        method: "POST",
        body: { toStatus: "in_progress", expectedVersion: current },
      });
      current = step.version;
    }
    return apiFetch<TaskRow>(`/tasks/${id}/status`, {
      method: "POST",
      body: { toStatus: to, expectedVersion: current },
    });
  });
}

export async function addChecklistItemAction(taskId: string, label: string) {
  return wrap(() =>
    apiFetch(`/tasks/${taskId}/checklist`, { method: "POST", body: { label: label.trim() } }),
  );
}

export async function toggleChecklistItemAction(taskId: string, itemId: string, isDone: boolean) {
  return wrap(() =>
    apiFetch(`/tasks/${taskId}/checklist/${itemId}`, { method: "PATCH", body: { isDone } }),
  );
}

export async function deleteChecklistItemAction(taskId: string, itemId: string) {
  return wrap(() => apiFetch(`/tasks/${taskId}/checklist/${itemId}`, { method: "DELETE" }));
}
