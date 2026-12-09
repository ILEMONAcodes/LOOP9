import { apiFetch } from "@/lib/api/server";
import { respond } from "@/lib/api/route";
import type {
  CompanySettings,
  LeaveCalendarItem,
  TimesheetPayload,
  LeaveBalance,
  TimeEntry,
  TimeSummary,
  UserRow,
} from "@/lib/api/types";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PAGE = 200;
/** 10 pages = 2000 segments per month; beyond that the table warns. */
const MAX_PAGES = 10;

/**
 * The backend returns at most 200 entries, newest first, with an inclusive `to`. Walk
 * backwards from the oldest entry seen; ties at the boundary are deduped by id.
 */
async function allEntries(userId: string, from: string, to: string) {
  const byId = new Map<string, TimeEntry>();
  let upper = to;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await apiFetch<TimeEntry[]>("/time/entries", { query: { from, to: upper, limit: PAGE, userId } });
    const before = byId.size;
    for (const r of rows) byId.set(r.id, r);
    if (rows.length < PAGE) return { entries: [...byId.values()], truncated: false };
    if (byId.size === before) break; // a full page of identical timestamps: cannot go further back
    upper = rows[rows.length - 1].startedAt;
  }
  return { entries: [...byId.values()], truncated: true };
}

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return respond<TimesheetPayload>(async () => {
    const { id } = await ctx.params;
    const requested = new URL(req.url).searchParams.get("month") ?? "";
    const month = MONTH_RE.test(requested) ? requested : currentMonth();
    const [y, m] = month.split("-").map(Number);

    // Pad the window by a day on each side so entries near midnight survive any timezone shift.
    const from = new Date(Date.UTC(y, m - 1, 0)).toISOString();
    const to = new Date(Date.UTC(y, m, 2)).toISOString();
    const first = `${month}-01`;
    const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;

    const [user, summary, balances, entries, leave, company] = await Promise.all([
      apiFetch<UserRow>(`/users/${id}`),
      apiFetch<TimeSummary>("/time/summary", { query: { month, userId: id } }),
      apiFetch<LeaveBalance[]>(`/users/${id}/leave-balances`, { query: { year: y } }),
      allEntries(id, from, to),
      apiFetch<LeaveCalendarItem[]>("/leave/calendar", {
        query: { startDate: first, endDate: last, userId: id },
      }),
      apiFetch<CompanySettings>("/company/settings").catch(() => null),
    ]);

    return {
      user,
      month,
      timezone: company?.timezone ?? "Europe/Berlin",
      summary,
      balances,
      entries: entries.entries,
      leave: leave.filter((l) => l.status === "approved"),
      truncated: entries.truncated,
    };
  });
}
