export type LeaveType = 'vacation' | 'overtime_compensation' | 'sick';
export type DayPart = 'full' | 'am' | 'pm';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LedgerKind = 'entitlement' | 'reservation' | 'consumption' | 'release' | 'adjustment';

export interface LeaveContext {
  userId: string;
  role: string;
  email?: string;
  /** Provenance of the outbox events written in this context (ARCH §5/§7). */
  source?: 'online' | 'sync';
  /** op_id when source='sync' (causation_id of emitted events). */
  causationId?: string | null;
}

export interface LeaveRequestRecord {
  id: string;
  user_id: string;
  type: LeaveType;
  start_date: string | Date;
  end_date: string | Date;
  first_day_part: DayPart;
  last_day_part: DayPart;
  days_requested: number | string;
  status: LeaveStatus;
  reason: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  client_request_id: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface LeaveDayAllocationRecord {
  id: string;
  leave_request_id: string;
  user_id: string;
  day: string | Date;
  part: DayPart;
  slot?: string;
  released_at: Date | null;
  created_at: Date;
}

export interface LeaveBalanceRecord {
  id: string;
  user_id: string;
  type: LeaveType;
  year: number;
  entitled_days: number | string;
  reserved_days: number | string;
  used_days: number | string;
  created_at: Date;
  updated_at: Date;
}

export interface LeaveBalanceSummary {
  type: LeaveType;
  year: number;
  entitledDays: number;
  reservedDays: number;
  usedDays: number;
  availableDays: number;
}

export interface LeaveLedgerEntryRecord {
  id: string;
  balance_id: string;
  leave_request_id: string | null;
  kind: LedgerKind;
  days: number | string;
  actor_id: string;
  note: string | null;
  created_at: Date;
}

export interface LeaveRequestWithDetails extends LeaveRequestRecord {
  allocations: LeaveDayAllocationRecord[];
  user?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    avatarUrl?: string | null;
  };
}

export interface LeaveCalendarItem {
  id: string;
  userId: string;
  userFullName: string;
  day: string;
  part: DayPart;
  type: LeaveType | 'absence';
  status: LeaveStatus;
  reason?: string;
}

export interface LeaveRow {
  id: string;
  userId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  daysRequested: number;
  status: LeaveStatus;
  decidedAt: Date | null;
  decidedBy: string | null;
}
