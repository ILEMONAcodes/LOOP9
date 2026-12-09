import { connection } from "next/server";

import { apiFetchOrLogin } from "@/lib/api/server";
import type { ClientRow, JobTitleRow, LeaveCalendarItem, Page, PresenceRow, ProjectAssignmentRow, ProjectRow, TaskRow, UserRow } from "@/lib/api/types";
import { dateKey } from "@/lib/time";
import { OverviewView } from "./OverviewView";

/** The company timezone that drives working days everywhere else in the suite. */
const TIMEZONE = "Europe/Berlin";

/** Local date (YYYY-MM-DD) "now" in the company timezone, per leave calendar semantics. */
function todayISO(): string {
  return dateKey(new Date(), TIMEZONE);
}

export default async function DashboardOverviewPage() {
  // Live admin data plus a "now" date: exclude the page from the static shell so it renders per request.
  await connection();
  const today = todayISO();
  const [projects, users, presence, tasks, leaveToday, jobTitles, clients] = await Promise.all([
    apiFetchOrLogin<ProjectRow[]>("/projects"),
    apiFetchOrLogin<UserRow[]>("/users"),
    apiFetchOrLogin<PresenceRow[]>("/presence"),
    apiFetchOrLogin<Page<TaskRow>>("/tasks", { query: { limit: 100 } }),
    // One day, pending + approved (owners/managers always see both statuses).
    apiFetchOrLogin<LeaveCalendarItem[]>("/leave/calendar", {
      query: { startDate: today, endDate: today },
    }),
    apiFetchOrLogin<JobTitleRow[]>("/admin/job-titles"),
    apiFetchOrLogin<ClientRow[]>("/clients"),
  ]);

  const assignmentLists = await Promise.all(
    projects.map((p) =>
      apiFetchOrLogin<ProjectAssignmentRow[]>(`/projects/${p.id}/assignments`).catch(() => [])
    )
  );
  const initialAssignments = assignmentLists.flat();

  return (
    <OverviewView
      projects={projects}
      employees={users.filter((u) => u.role === "technician")}
      presence={presence}
      tasks={tasks.items}
      leaveToday={leaveToday}
      clients={clients}
      initialJobTitles={jobTitles}
      initialAssignments={initialAssignments}
    />
  );
}
