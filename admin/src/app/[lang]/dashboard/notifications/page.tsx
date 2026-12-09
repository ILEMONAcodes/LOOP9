import { apiFetchOrLogin } from "@/lib/api/server";
import type { NotificationRow, Page } from "@/lib/api/types";
import { NotificationsView } from "./NotificationsView";

export default async function NotificationsPage() {
  const page = await apiFetchOrLogin<Page<NotificationRow>>("/notifications", { query: { limit: 30 } });
  return <NotificationsView initial={page} />;
}
