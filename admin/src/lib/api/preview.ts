/**
 * UI preview mode (ADMIN_PREVIEW=1 in .env.local): lets you browse the dashboard without a login or a
 * running backend. `apiFetch` answers from the sample data below instead of calling the API, and the
 * proxy skips the session gate. Remove the flag to get the real auth flow and backend back.
 */
import type {
  ActivityPage,
  AuditEntry,
  ChatRoom,
  ClientRow,
  CompanySettings,
  JobTitleRow,
  LeaveRequestItem,
  MaterialConsumption,
  MaterialRow,
  Me,
  NotificationRow,
  Page,
  PresenceRow,
  ProjectRow,
  RadarCategory,
  TaskRow,
  TimeEntry,
  TimeSummary,
  UserRow,
  VehicleRow,
} from "@/lib/api/types";

// Never active in production builds (e.g. on Vercel): it would otherwise bypass the login gate.
export const PREVIEW_MODE = process.env.ADMIN_PREVIEW === "1" && process.env.NODE_ENV !== "production";

const NOW = new Date();
const iso = (daysAgo = 0, hour = 8) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const ymd = (daysAhead = 0) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
};
const page = <T,>(items: T[]): Page<T> => ({ items, nextCursor: null, hasMore: false });

const ME: Me = {
  id: "u-owner",
  email: "owner@example.com",
  role: "owner",
  firstName: "Preview",
  lastName: "Owner",
  name: "Preview Owner",
  personnelNumber: "0001",
  status: "active",
  dailyTargetMinutes: 480,
  weeklyTargetMinutes: 2400,
  driverLicense: null,
  avatarId: null,
  locale: "en",
  phone: "+49 170 0000000",
  address: null,
  lastLoginAt: iso(0, 7),
  version: 1,
};

const PEOPLE: [string, string, string, UserRow["status"]][] = [
  ["Lena", "Fischer", "1001", "active"],
  ["Jonas", "Weber", "1002", "active"],
  ["Mara", "Schulz", "1003", "active"],
  ["Tim", "Becker", "1004", "active"],
  ["Sofia", "Hoffmann", "1005", "active"],
  ["Noah", "Klein", "1006", "pending_approval"],
  ["Emma", "Wolf", "1007", "pending_verification"],
  ["Paul", "Richter", "1008", "deactivated"],
];

const USERS: UserRow[] = [
  {
    id: ME.id,
    email: ME.email,
    phone: ME.phone,
    role: "owner",
    first_name: ME.firstName,
    last_name: ME.lastName,
    personnel_number: ME.personnelNumber,
    status: "active",
    daily_target_minutes: 480,
    weekly_target_minutes: 2400,
    locale: "en",
    last_login_at: ME.lastLoginAt,
    version: 1,
    created_at: iso(120),
    updated_at: iso(1),
  },
  ...PEOPLE.map(
    ([first, last, nr, status], i): UserRow => ({
      id: `u-${i + 1}`,
      email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
      phone: `+49 151 55500${i + 10}`,
      role: "technician",
      first_name: first,
      last_name: last,
      personnel_number: nr,
      status,
      daily_target_minutes: 480,
      weekly_target_minutes: 2400,
      locale: "en",
      last_login_at: iso(i),
      version: 1,
      created_at: iso(90 - i),
      updated_at: iso(i),
    }),
  ),
];

const RADAR: RadarCategory[] = ["on_site_verified", "driving", "working", "on_site_verified", "on_leave"];
const PRESENCE: PresenceRow[] = USERS.filter((u) => u.role === "technician" && u.status === "active").map((u, i) => ({
  user_id: u.id,
  first_name: u.first_name,
  last_name: u.last_name,
  state: i === 1 ? "driving" : "working",
  verified: i !== 2,
  radar_category: RADAR[i % RADAR.length],
  project_id: `p-${(i % 4) + 1}`,
  state_changed_at: iso(0, 7 + (i % 3)),
}));

const PROJECT_NAMES: [string, string, ProjectRow["status"], string][] = [
  ["Office Tower Retrofit", "OTR-01", "active", "Friedrichstraße 12, Berlin"],
  ["Solar Roof Hamburg", "SRH-02", "active", "Hafenstraße 8, Hamburg"],
  ["Clinic Wiring", "CLW-03", "planned", "Klinikweg 3, München"],
  ["Warehouse HVAC", "WHV-04", "completed", "Industrieallee 40, Köln"],
  ["School Network", "SCN-05", "archived", "Schulstraße 1, Leipzig"],
];
const PROJECTS: ProjectRow[] = PROJECT_NAMES.map(([name, code, status, address], i) => ({
  id: `p-${i + 1}`,
  client_id: `c-${(i % 2) + 1}`,
  name,
  code,
  address,
  latitude: 52.52 + i * 0.1,
  longitude: 13.4 + i * 0.1,
  geofence_radius_m: 150,
  access_instructions: i === 0 ? "Check in at the front desk, badge required." : null,
  status,
  work_type: (i === 0 ? "wdvs" : i === 1 ? "painting" : i === 3 ? "demolition" : "renovation") as ProjectRow["work_type"],
  unit: i % 2 === 0 ? "m²" : null,
  price_per: i % 2 === 0 ? 12.5 : null,
  eur_per_hour: i % 2 === 0 ? 45 : null,
  start_date: ymd(-(10 + i)),
  end_date: ymd(60 + i * 10),
  reminder_date: ymd(5 + i),
  version: 1,
  created_at: iso(60 - i),
  updated_at: iso(i),
  schedule: i % 2 === 0 ? { timecalculation: true, schedule: [
    { kind: "window" as const, day: 1, start: "07:00", end: "15:00" },
    { kind: "break" as const, day: 1, start: "12:00", end: "12:30" },
    { kind: "window" as const, day: 3, start: "08:00", end: "16:30" },
  ] } : { timecalculation: false, schedule: [] },
}));

const CLIENTS: ClientRow[] = [
  { id: "c-1", name: "Nordlicht GmbH", external_ref: "K-1001", created_at: iso(200), updated_at: iso(10) },
  { id: "c-2", name: "Stadtwerke Süd", external_ref: "K-1002", created_at: iso(180), updated_at: iso(8) },
];

const TASKS: TaskRow[] = [
  ["Install distribution board", "high", "in_progress"],
  ["Pull cables, floor 3", "normal", "open"],
  ["Safety inspection", "urgent", "open"],
  ["Label circuits", "low", "done"],
  ["Final measurements", "normal", "done"],
  ["Mount panels, section A", "high", "in_progress"],
].map(([title, priority, status], i) => ({
  id: `t-${i + 1}`,
  project_id: `p-${(i % 3) + 1}`,
  title,
  description: "Sample task for the UI preview.",
  priority: priority as TaskRow["priority"],
  status: status as TaskRow["status"],
  assignee_id: `u-${(i % 5) + 1}`,
  due_date: ymd(i - 1),
  access_instructions: null,
  created_by: ME.id,
  started_at: status === "open" ? null : iso(2),
  completed_at: status === "done" ? iso(1) : null,
  version: 1,
  created_at: iso(10),
  updated_at: iso(1),
  checklist: [
    { id: `ck-${i}-1`, task_id: `t-${i + 1}`, position: 1, label: "Prepare tools", is_done: true, done_at: iso(1), done_by: "u-1" },
    { id: `ck-${i}-2`, task_id: `t-${i + 1}`, position: 2, label: "Complete work", is_done: status === "done", done_at: null, done_by: null },
  ],
}));

const MATERIALS: MaterialRow[] = [
  ["Copper cable 3x2.5", "CBL-325", "Cable", "m", 420, 1.8],
  ["Circuit breaker 16A", "BRK-016", "Breakers", "pcs", 36, 7.5],
  ["Junction box", "JNB-100", "Boxes", "pcs", 0, 2.4],
  ["Cable ties 200mm", "CTI-200", "Fixings", "pcs", 900, 0.05],
].map(([name, sku, category, unit, qty, price], i) => ({
  id: `m-${i + 1}`,
  sku: sku as string,
  name: name as string,
  category: category as string,
  unit: unit as string,
  available_quantity: qty as number,
  unit_price: price as number,
  version: 1,
}));

const CONSUMPTION: MaterialConsumption[] = [
  {
    id: "mc-1",
    material_id: "m-1",
    task_id: "t-1",
    project_id: "p-1",
    user_id: "u-1",
    quantity: 35,
    unit: "m",
    manual_name: null,
    manual_unit: null,
    note: null,
    created_at: iso(1),
    sku: "CBL-325",
    name: "Copper cable 3x2.5",
  },
];

const NOTIFICATIONS: NotificationRow[] = [
  ["Leave request", "Lena Fischer requested vacation."],
  ["New employee", "Noah Klein is waiting for approval."],
  ["Export finished", "Timesheet export for last month is ready."],
].map(([title, body], i) => ({
  id: `n-${i + 1}`,
  user_id: ME.id,
  type: "info",
  title,
  body,
  data: null,
  dedupe_key: null,
  created_at: iso(i),
  read_at: i === 2 ? iso(0) : null,
}));

const LEAVE: LeaveRequestItem[] = [
  {
    id: "l-1",
    user_id: "u-1",
    type: "vacation",
    start_date: ymd(7),
    end_date: ymd(11),
    first_day_part: "full",
    last_day_part: "full",
    days_requested: 5,
    status: "pending",
    reason: "Family trip",
    decided_by: null,
    decided_at: null,
    decision_note: null,
    version: 1,
    created_at: iso(1),
    user: { id: "u-1", firstName: "Lena", lastName: "Fischer", email: "lena.fischer@example.com" },
  },
  {
    id: "l-2",
    user_id: "u-2",
    type: "sick",
    start_date: ymd(-3),
    end_date: ymd(-2),
    first_day_part: "full",
    last_day_part: "full",
    days_requested: 2,
    status: "approved",
    reason: null,
    decided_by: ME.id,
    decided_at: iso(2),
    decision_note: null,
    version: 2,
    created_at: iso(4),
    user: { id: "u-2", firstName: "Jonas", lastName: "Weber", email: "jonas.weber@example.com" },
  },
];

const COMPANY: CompanySettings = {
  id: "co-1",
  name: "Counted Technology (preview)",
  timezone: "Europe/Berlin",
  holiday_region: "DE-BE",
  settings: {},
};

const JOB_TITLES: JobTitleRow[] = [
  { id: "jt-1", name: "Site Manager", created_at: iso(10), updated_at: iso(10) },
  { id: "jt-2", name: "Electrician", created_at: iso(8), updated_at: iso(8) },
  { id: "jt-3", name: "HVAC Specialist", created_at: iso(5), updated_at: iso(5) },
];

const VEHICLES: VehicleRow[] = [
  {
    id: "v-1",
    plate: "B-CT 1234",
    label: "Van 1",
    created_at: iso(300),
    updated_at: iso(5),
    assigned_user_id: "u-1",
    valid_from: ymd(-30),
    valid_to: null,
  },
];

const ROOMS: ChatRoom[] = [
  { id: "r-1", type: "group", name: "All hands", last_seq: 0, unread_count: 2, members: [], last_message: null },
];

const TIME_SUMMARY: TimeSummary = {
  workedSeconds: 0,
  workedMinutes: 0,
  workedHours: 0,
  workedFormatted: "0:00",
  targetSeconds: 0,
  targetMinutes: 0,
  targetHours: 0,
  targetFormatted: "0:00",
  workingDays: 0,
  month: ymd().slice(0, 7),
};

const ACTIVITY: ActivityPage = { data: [], meta: { limit: 50, nextCursor: null } };

/** A few weekdays of work entries so timesheet screens have something to show. */
function timeEntries(): TimeEntry[] {
  const out: TimeEntry[] = [];
  for (let back = 1; out.length < 16; back++) {
    const day = new Date(NOW);
    day.setDate(day.getDate() - back);
    if (day.getDay() === 0 || day.getDay() === 6) continue;
    const at = (h: number, m = 0) => {
      const d = new Date(day);
      d.setHours(h, m, 0, 0);
      return d.toISOString();
    };
    const project = PROJECTS[back % 3];
    out.push(
      {
        id: `te-w-${back}`, shiftId: `s-${back}`, userId: "u-1", type: "work",
        projectId: project.id, projectName: project.name, projectCode: project.code, projectAddress: project.address,
        startedAt: at(8), endedAt: at(16, 30), durationSeconds: 8.5 * 3600 - 1800, status: "closed",
        isVerifiedOnsite: true, claimedStartedAt: null,
      },
    );
  }
  return out;
}

const AUDIT: AuditEntry[] = [
  ["user.approve", "user", "u-6", null],
  ["time_entry.correct", "time_entry", "te-w-1", "Forgot to clock out"],
  ["project.update", "project", "p-2", null],
].map(([action, entity_type, entity_id, reason], i) => ({
  id: `a-${i + 1}`,
  actor_id: ME.id,
  actor_role: "owner",
  action: action as string,
  entity_type: entity_type as string,
  entity_id: entity_id as string,
  before: null,
  after: null,
  reason: reason as string | null,
  request_id: null,
  ip: null,
  at: iso(i, 9),
}));

/** Sample answer for a GET path; undefined falls through to an empty list. */
function sampleFor(path: string): unknown {
  const clean = path.split("?")[0];
  if (clean === "/auth/me") return ME;
  if (clean === "/users") return USERS;
  const user = clean.match(/^\/users\/([^/]+)$/);
  if (user) return USERS.find((u) => u.id === user[1]) ?? USERS[1];
  if (clean.endsWith("/cost-rates") || clean.endsWith("/leave-balances")) return [];
  if (clean === "/presence") return PRESENCE;
  if (clean === "/projects") return PROJECTS;
  const project = clean.match(/^\/projects\/([^/]+)$/);
  if (project) return PROJECTS.find((p) => p.id === project[1]) ?? PROJECTS[0];
  if (clean === "/clients") return CLIENTS;
  if (clean === "/tasks") return page(TASKS);
  if (clean === "/materials") return MATERIALS;
  if (clean === "/materials/consumption") return CONSUMPTION;
  if (clean === "/notifications") return page(NOTIFICATIONS);
  if (clean === "/leave/requests") return page(LEAVE);
  if (clean === "/company/settings") return COMPANY;
  if (clean === "/admin/job-titles") return JOB_TITLES;
  if (clean === "/vehicles") return VEHICLES;
  if (clean === "/chat/rooms") return ROOMS;
  if (clean === "/time/summary") return TIME_SUMMARY;
  if (clean === "/activity-log") return ACTIVITY;
  if (clean === "/audit-log") return { data: AUDIT, meta: { limit: 50, nextCursor: null } };
  if (clean === "/time/entries") return timeEntries();
  return [];
}

export function previewResponse(method: string, path: string): unknown {
  if (method !== "GET") return {};
  return sampleFor(path);
}
