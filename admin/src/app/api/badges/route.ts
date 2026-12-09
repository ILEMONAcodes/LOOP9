import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type { Page, UserRow } from "@/lib/api/types";

export function GET() {
  return respond(async () => {
    const [notifications, leave, rooms, users] = await Promise.all([
      apiFetch<Page<unknown>>("/notifications", { query: { unreadOnly: true, limit: 100 } }),
      apiFetch<Page<unknown>>("/leave/requests", { query: { status: "pending", limit: 100 } }),
      apiFetch<{ unread_count?: number | string }[]>("/chat/rooms"),
      apiFetch<UserRow[]>("/users"),
    ]);
    return {
      unreadNotifications: notifications.items.length,
      pendingAbsences: leave.items.length,
      unreadMessages: rooms.reduce((sum, r) => sum + Number(r.unread_count ?? 0), 0),
      pendingApprovals: users.filter((u) => u.status === "pending_approval").length,
    };
  });
}
