import { apiUrl } from './config';

/**
 * Domain bindings against the existing backend contracts (plan.md P2/P3).
 * Lists accept server pagination; errors propagate as AxiosErrors and are
 * mapped by format-error.ts where user-facing.
 */

export type TimeStateResult = {
  // Shape per backend GET /time/state (verified below with optional numbering):
  state: string | null; // null → idle
  elapsed_seconds?: number;
  shift?: {
    id: string;
    current_state: string;
    started_at: string;
    needs_review?: boolean;
    version?: number;
  } | null;
  open_segment?: { type: string; project_id?: string | null; started_at: string } | null;
  today_worked_seconds?: number | null;
  [key: string]: unknown;
};

export type TimeEntry = {
  id: string;
  type: string;
  startedAt: string;
  endedAt?: string | null;
  durationSeconds?: number | null;
  projectName?: string | null;
};

export type TransitionResult = Record<string, unknown>; // response shares the /time/state shape

export type ProjectOption = { id: string; name: string; code: string };

export type TaskItem = {
  id: string;
  title: string;
  description?: string | null;
  status: 'open' | 'in_progress' | 'done' | 'cancelled';
  priority: string;
  due_date: string | null;
  project_id?: string | null;
  project_name?: string | null;
  version: number;
  checklist?: ChecklistItem[];
};

export type ChecklistItem = {
  id: string;
  label: string;
  is_done: boolean;
};

export type MaterialCatalogItem = {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  available_quantity: string;
  unit_price: string | null;
  version: number;
};

export type LeaveRequest = {
  id: string;
  type: 'vacation' | 'overtime_compensation' | 'sick';
  start_date: string;
  end_date: string;
  first_day_part: string;
  last_day_part: string;
  days_requested: string | number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reason?: string | null;
  created_at?: string;
};

export type LeaveBalance = {
  type: string;
  year: number;
  entitledDays?: string | number;
  reservedDays?: string | number;
  usedDays?: string | number;
  availableDays?: string | number;
  entitled_days?: string | number;
  reserved_days?: string | number;
  used_days?: string | number;
};

async function request<T>(method: 'get' | 'post' | 'patch' | 'delete', url: string, data?: unknown, params?: Record<string, unknown>): Promise<T> {
  // Routes through the authed axios instance (refresh queue lives there).
  const { api } = await import('./api');
  const config = params ? { params } : undefined;
  // Axios GET/DELETE requests take their config as the second argument;
  // POST/PATCH take body data first and config second. Passing config third
  // for GET silently drops query parameters such as the history date range.
  const response = method === 'get' || method === 'delete'
    ? await (api as any)[method](url, config)
    : await (api as any)[method](url, data, config);
  // Unwrap the axios envelope — the authed client has no response-data mapper.
  return (response?.data ?? response) as T;
}

export const timeApi = {
  state: () => request<TimeStateResult>('get', apiUrl('/time/state')),
  // GET /time/entries?from=…&to=…&limit=… — rows { type, duration_seconds, ended_at, … }
  getEntries: (fromIso?: string, toIso?: string, limit = 500) =>
    request<TimeEntry[]>('get', apiUrl('/time/entries'), undefined, {
      ...(fromIso ? { from: fromIso } : {}),
      ...(toIso ? { to: toIso } : {}),
      limit,
    }),
  summarizeToday: (fromIso: string, toIso?: string) =>
    timeApi.getEntries(fromIso, toIso, 200),
  // TransitionDto: { toState: 'working'|'driving'|'break'|'stopped', projectId?, location? } — camelCase (verified against backend dto).
  transitions: (payload: { toState: 'working' | 'driving' | 'break' | 'stopped'; projectId?: string; location?: unknown }) =>
    request<TransitionResult>('post', apiUrl('/time/transitions'), payload),
  projects: () => request<ProjectOption[]>('get', apiUrl('/projects')),
};

export const taskApi = {
  mine: () => request<TaskItem[]>('get', apiUrl('/tasks/mine')),
  status: (id: string, toStatus: string) =>
    request<TaskItem>('post', apiUrl(`/tasks/${id}/status`), { toStatus }),
  toggleChecklist: (id: string, itemId: string, isDone: boolean) =>
    request<TaskItem>('patch', apiUrl(`/tasks/${id}/checklist/${itemId}`), { isDone }),
};

export const materialApi = {
  catalog: () => request<MaterialCatalogItem[]>('get', apiUrl('/materials')),
  // Backend route is GET /materials/consumption (role-scoped; technicians list their own).
  myConsumptions: () =>
    request<Record<string, unknown>[]>('get', apiUrl('/materials/consumption')),
  consume: (payload: {
    materialId: string;
    quantity: number;
    taskId?: string;
    projectId?: string;
    clientRequestId?: string;
    note?: string;
  }) => request<Record<string, unknown>>('post', apiUrl('/materials/consumption'), payload),
};

export const leaveApi = {
  list: (params?: { type?: string; year?: number; limit?: number }) =>
    request<{ items: LeaveRequest[]; nextCursor: string | null; hasMore: boolean }>(
      'get',
      apiUrl('/leave/requests'),
      undefined,
      params,
    ),
  balances: () => request<LeaveBalance[]>('get', apiUrl('/leave/balances/me')),
  create: (payload: {
    type: string;
    startDate: string;
    endDate: string;
    firstDayPart?: string;
    lastDayPart?: string;
    reason?: string;
  }) => request<LeaveRequest>('post', apiUrl('/leave/requests'), payload),
  cancel: (id: string) => request<LeaveRequest>('post', apiUrl(`/leave/requests/${id}/cancel`), {}),
};
