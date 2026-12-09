/** Shapes returned by the NestJS backend (see backend/src/modules/*). Mixed casing mirrors the API. */

export type Role = "owner" | "manager" | "technician";
export type UserStatus =
  | "invited"
  | "pending_verification"
  | "pending_approval"
  | "active"
  | "deactivated";

/** GET /auth/me (camelCase) */
export interface Me {
  id: string;
  email: string | null;
  role: Role;
  firstName: string;
  lastName: string;
  name: string;
  personnelNumber: string | null;
  status: UserStatus;
  dailyTargetMinutes: number | null;
  weeklyTargetMinutes: number | null;
  driverLicense: string | null;
  avatarId: string | null;
  locale: string | null;
  phone: string | null;
  address: string | null;
  lastLoginAt: string | null;
  jobTitleId?: string | null;
  jobTitleName?: string | null;
  version: number;
}

/** GET /users (snake_case rows) */
export interface UserRow {
  id: string;
  email: string | null;
  phone: string | null;
  role: Role;
  first_name: string;
  last_name: string;
  personnel_number: string | null;
  status: UserStatus;
  daily_target_minutes: number | null;
  weekly_target_minutes: number | null;
  /** Admin-editable address line (§7). */
  address?: string | null;
  locale: string | null;
  last_login_at: string | null;
  job_title_id?: string | null;
  job_title_name?: string | null;
  driver_license?: boolean | null;
  driverLicense?: boolean | null;
  mobile_enabled?: boolean | null;
  mobileEnabled?: boolean | null;
  location_verification_required?: boolean | null;
  locationVerification?: boolean | null;
  version: number;
  created_at: string;
  updated_at: string;
  /** Public URL of the user's uploaded profile picture (null when none). */
  avatarUrl?: string | null;
}

export type RadarCategory = "on_leave" | "driving" | "on_site_verified" | "working" | "break" | "off_duty";
export type TimeState = "idle" | "working" | "driving" | "break" | "stopped";

/** GET /presence */
export interface PresenceRow {
  user_id: string;
  first_name: string;
  last_name: string;
  state: TimeState;
  verified: boolean | null;
  radar_category: RadarCategory;
  project_id: string | null;
  state_changed_at: string | null;
}

export type ProjectStatus = "planned" | "active" | "completed" | "archived";

export type ProjectWorkType = "wdvs" | "painting" | "renovation" | "demolition" | "other";

/** One work-time window or break of a project (§6D). Sidecar of GET /projects. */
export interface ProjectScheduleRowApi {
  kind: "window" | "break";
  /** ISO-8601 weekday: 1 = Monday … 7 = Sunday. Times are Europe/Berlin local "HH:MM". */
  day: number;
  start: string;
  end: string;
}

/** Screenshot-218 project fields (§6). */
export interface ProjectRow {
  id: string;
  client_id: string | null;
  name: string;
  code: string;
  address: string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  geofence_radius_m: number;
  access_instructions: string | null;
  status: ProjectStatus;
  work_type: ProjectWorkType | null;
  unit: string | null;
  price_per: number | string | null;
  eur_per_hour: number | string | null;
  start_date: string | null;
  end_date: string | null;
  reminder_date: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  /** Attached schedule; `timecalculation` + rows. */
  schedule?: { timecalculation: boolean; schedule: ProjectScheduleRowApi[] };
}

/** GET /projects/:id/assignments (§6E) */
export interface ProjectAssignmentRow {
  id: string;
  project_id: string;
  user_id: string;
  from_date: string;
  to_date: string | null;
  status: "active" | "ended";
  first_name: string;
  last_name: string;
  role: Role;
  is_current: boolean;
  avatarUrl?: string | null;
}

export interface ClientRow {
  id: string;
  name: string;
  external_ref: string | null;
  created_at: string;
  updated_at: string;
}

export type TaskStatus = "open" | "in_progress" | "done" | "cancelled";
export type TaskPriority = "low" | "normal" | "high" | "urgent";

export interface ChecklistItem {
  id: string;
  task_id: string;
  position: number;
  label: string;
  is_done: boolean;
  done_at: string | null;
  done_by: string | null;
}

export interface TaskRow {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  assignee_id: string | null;
  due_date: string | null;
  access_instructions: string | null;
  created_by: string | null;
  started_at: string | null;
  completed_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  checklist?: ChecklistItem[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export type LeaveType = "vacation" | "overtime_compensation" | "sick";
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface MaterialRow {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  unit: string;
  available_quantity: number | string;
  unit_price: number | string | null;
  version: number;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  dedupe_key: string | null;
  created_at: string;
  read_at: string | null;
}

export interface CompanySettings {
  id: string;
  name: string;
  timezone: string;
  holiday_region: string | null;
  settings: Record<string, unknown> | null;
}

export interface AuditEntry {
  id: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  request_id: string | null;
  ip: string | null;
  at: string;
}

export type ExportType = "datev_lodas" | "datev_lug" | "timesheet_pdf" | "jobcost_csv";
export type ExportStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface ExportJob {
  id: string;
  type: ExportType;
  status: ExportStatus;
  period: { start: string; end: string };
  warnings: string[];
  error_code: string | null;
  files: { id: string; file_name: string; content_type: string; size_bytes: number; sha256: string }[];
  format_version: string | null;
  created_at: string;
}

export interface TimeEntry {
  id: string;
  shiftId: string;
  userId: string;
  type: "work" | "travel" | "break";
  projectId: string | null;
  projectName: string | null;
  projectCode: string | null;
  projectAddress: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  status: string;
  isVerifiedOnsite: boolean | null;
  claimedStartedAt: string | null;
}

export interface TimeSummary {
  workedSeconds: number;
  workedMinutes: number;
  workedHours: number;
  workedFormatted: string;
  targetSeconds: number;
  targetMinutes: number;
  targetHours: number;
  targetFormatted: string;
  workingDays: number;
  month: string;
}

export interface LeaveBalance {
  type: "vacation" | "overtime_compensation";
  year: number;
  entitledDays: number;
  reservedDays: number;
  usedDays: number;
  availableDays: number;
}

export interface LeaveCalendarItem {
  id: string;
  userId: string;
  /** Manager responses embed the joined employee name (leave.service.ts getCalendar). */
  userFullName?: string;
  day: string;
  part: string;
  type: LeaveType | "absence";
  status: string;
  reason?: string;
}

/** Payload of /api/employees/:id/timesheet */
export interface TimesheetPayload {
  user: UserRow;
  month: string;
  timezone: string;
  summary: TimeSummary;
  balances: LeaveBalance[];
  entries: TimeEntry[];
  leave: LeaveCalendarItem[];
  truncated: boolean;
}

export interface LeaveRequestItem {
  id: string;
  user_id: string;
  type: LeaveType;
  start_date: string;
  end_date: string;
  first_day_part: "full" | "am" | "pm";
  last_day_part: "full" | "am" | "pm";
  days_requested: number | string;
  status: LeaveStatus;
  reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  version: number;
  created_at: string;
  user?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    avatarUrl?: string | null;
  };
}

export interface MaterialConsumption {
  id: string;
  material_id: string | null;
  task_id: string | null;
  project_id: string | null;
  user_id: string;
  quantity: number | string;
  unit: string | null;
  manual_name: string | null;
  manual_unit: string | null;
  note: string | null;
  created_at: string;
  sku: string | null;
  name: string | null;
}

export interface ChatMember {
  room_id: string;
  user_id: string;
  role: "member" | "moderator";
  first_name?: string;
  last_name?: string;
  email?: string;
  avatar_url?: string | null;
}

export interface ChatMessageAttachment {
  id: string;
  url?: string;
  content_type: string;
}

export interface ChatMessage {
  id: string;
  room_id: string;
  sender_id: string;
  client_message_id: string;
  body: string;
  seq: number | string;
  created_at: string;
  deleted_at: string | null;
  first_name?: string;
  last_name?: string;
  attachments?: ChatMessageAttachment[];
  read_by?: string[];
}

export interface ChatRoom {
  id: string;
  type: "direct" | "group";
  name: string | null;
  last_seq: number | string;
  unread_count?: number;
  members?: ChatMember[];
  last_message?: ChatMessage | null;
  /** Set on group rooms created for a project (GET /chat/rooms returns it). */
  project_id?: string | null;
}

export interface DirectoryUser {
  id: string;
  firstName: string;
  lastName: string;
  role: Role;
  avatarUrl?: string | null;
}

export type TimesheetStatus = "generated" | "employee_confirmed" | "finalized" | "superseded";

/** GET /timesheets */
export interface TimesheetRow {
  id: string;
  user_id: string;
  first_name: string;
  last_name: string;
  period_month: string;
  status: TimesheetStatus | string;
  revision: number;
  document_sha256: string | null;
  generated_at: string | null;
  employee_confirmed_at: string | null;
  finalized_at: string | null;
  supersedes_id: string | null;
}

/** GET /sync/conflicts */
export interface SyncConflict {
  id: string;
  user_id: string;
  entity_type: string;
  entity_id: string | null;
  conflict_type: string;
  details: Record<string, unknown> | null;
  status: "open" | "resolved" | "dismissed";
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  op_id: string | null;
  op_type: string | null;
  client_ts: string | null;
  effective_ts: string | null;
}

/** GET /activity-log — activity_log rows (server errors and info events) */
export interface ActivityEntry {
  id: number | string;
  kind: "error" | "info";
  code: string;
  message: string;
  stack: string | null;
  status_code: number | null;
  path: string | null;
  method: string | null;
  user_id: string | null;
  request_id: string | null;
  ip: string | null;
  context: Record<string, unknown> | null;
  at: string;
  userFirstName?: string | null;
  userLastName?: string | null;
  userEmail?: string | null;
}

export interface ActivityPage {
  data: ActivityEntry[];
  meta: { limit: number; nextCursor: string | null };
}

/** GET /vehicles (current assignment joined in) */
export interface VehicleRow {
  id: string;
  plate: string;
  label: string | null;
  created_at: string;
  updated_at: string;
  assigned_user_id: string | null;
  valid_from: string | null;
  valid_to: string | null;
}

/** GET /vehicles/:id/assignments */
export interface VehicleAssignment {
  id: string;
  vehicle_id: string;
  user_id: string;
  valid_from: string;
  valid_to: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
}

/** GET /users/:id/cost-rates */
export interface CostRate {
  id: string;
  user_id: string;
  labor_rate_per_hour: number | string;
  travel_rate_per_hour: number | string;
  valid_from: string;
  valid_to: string | null;
  created_at: string;
}

/** GET /admin/job-titles */
export interface JobTitleRow {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}
