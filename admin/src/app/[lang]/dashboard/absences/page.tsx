import { apiFetchOrLogin } from "@/lib/api/server";
import type { LeaveRequestItem, Page } from "@/lib/api/types";
import { AbsencesView } from "./AbsencesView";

/** Pending requests must never be cut off; 10 pages of 100 is far beyond a real backlog. */
const MAX_PENDING_PAGES = 10;

async function allPending() {
  const items: LeaveRequestItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PENDING_PAGES; page++) {
    const res: Page<LeaveRequestItem> = await apiFetchOrLogin<Page<LeaveRequestItem>>("/leave/requests", {
      query: { status: "pending", limit: 100, cursor },
    });
    items.push(...res.items);
    if (!res.hasMore || !res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return items;
}

export default async function AbsencesPage() {
  // Every pending request, plus the latest 100 of any status for the history tabs.
  const [pending, recent] = await Promise.all([
    allPending(),
    apiFetchOrLogin<Page<LeaveRequestItem>>("/leave/requests", { query: { limit: 100 } }),
  ]);
  const byId = new Map([...recent.items, ...pending].map((r) => [r.id, r]));
  const requests = [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));

  return <AbsencesView requests={requests} hasMore={recent.hasMore} />;
}
