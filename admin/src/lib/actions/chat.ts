"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";

export async function createGroupChatAction(name: string, memberIds: string[]): Promise<ActionResult<{ id: string }>> {
  try {
    const room = await apiFetch<{ id: string }>("/chat/rooms", {
      method: "POST",
      body: { name: name.trim(), memberIds },
    });
    return { ok: true, data: { id: room.id } };
  } catch (e) {
    return actionError(e);
  }
}

/**
 * Screenshot 219, 1st card button: looks up the group room bound to the
 * project without creating anything (GET /chat/projects/:projectId/room).
 * A miss (404 PROJECT_ROOM_NOT_FOUND) surfaces as "no active group chat for
 * this project" instead of silently creating a room. New projects get their
 * room auto-created in the same transaction as the project itself, so this
 * only ever misses on legacy projects.
 */
export async function findProjectRoomAction(projectId: string): Promise<ActionResult<{ id: string }>> {
  try {
    return { ok: true, data: await apiFetch<{ id: string }>(`/chat/projects/${projectId}/room`) };
  } catch (e) {
    return actionError(e);
  }
}

export async function setChatMemberAction(roomId: string, userId: string, member: boolean): Promise<ActionResult> {
  try {
    await apiFetch(member ? `/chat/rooms/${roomId}/members` : `/chat/rooms/${roomId}/members/${userId}`, {
      method: member ? "POST" : "DELETE",
      ...(member ? { body: { userId } } : {}),
    });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}
