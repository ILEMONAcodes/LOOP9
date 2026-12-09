/**
 * C9 export source-data contracts and job reporting (ARCHITECTURE.md §8.5,
 * IMPLEMENTATION_PLAN.md C9). Row shapes that depend on Developer 1/3 data
 * model live here as versioned `v1` read contracts; Dev1 (rates, time) and
 * Dev3 (leave) own the underlying services.
 */

export const EXPORT_SOURCE_CONTRACT_VERSION = 'v1' as const;

/** C5/C9: active segments clipped at company-local midnight (ARCHITECTURE §8.5). */
export interface TimeSummaryRow {
  entryId: string;
  userId: string;
  shiftId: string;
  /** 'work' | 'travel' | 'break'; 'break' rows carry no project. */
  type: string;
  projectId: string | null;
  projectName: string | null;
  /** ISO timestamp (UTC) of the segment start. */
  startedAt: string;
  endedAt: string | null;
  /** Seconds; open segments measured to the period clip edge at read time. */
  durationSeconds: number | null;
  isVerifiedOnsite: boolean;
  /** Set when this active row replaces a corrected original (v1 addition).
   *  Optional so older producers stay compatible with the contract. */
  supersedesId?: string | null;
  /** Active status flag for the read contract; superseded/voided excluded. */
  status: 'active';
}

export interface RateRow {
  userId: string;
  laborRatePerHour: string | null;
  travelRatePerHour: string | null;
  /** Rates valid on the covered interval; matching period captured by source. */
  validFrom: string;
  validTo: string | null;
}

export interface LeaveRow {
  userId: string;
  requestId: string;
  /** 'vacation' | 'overtime_compensation' | 'sick'. */
  type: string;
  day: string;
  /** 'full' | 'am' | 'pm'. */
  part: string;
  /** numeric days ('1.0' / '0.5'). */
  days: string;
  status: string;
}

/**
 * PRD Q2: Materials ownership is open. Until a source exists the material
 * bucket is empty with warning EXPORT_MATERIALS_UNAVAILABLE, never silently
 * omitted. The row shape follows DDS §12 snapshot fields.
 */
export interface MaterialCostRow {
  projectId: string;
  projectName: string | null;
  materialId: string;
  quantity: string;
  unitCostSnapshot: string;
  unitPriceSnapshot: string;
  loggedAt: string;
}

export type ExportJobType = 'datev_lodas' | 'datev_lug' | 'timesheet_pdf' | 'jobcost_csv';

export type ExportJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

/** Warning codes (ARCHITECTURE §8.5, PRD BR-X1, PRD Q2). */
export const EXPORT_WARNINGS = {
  MISSING_RATE: 'EXPORT_MISSING_RATE',
  MATERIALS_UNAVAILABLE: 'EXPORT_MATERIALS_UNAVAILABLE',
  PROJECTLESS_WORK_EXCLUDED: 'EXPORT_PROJECTLESS_WORK_EXCLUDED',
  BREAK_EXCLUDED: 'EXPORT_BREAK_EXCLUDED',
  OPEN_SHIFTS: 'EXPORT_OPEN_SHIFTS',
  PRECONDITION_FAILED: 'EXPORT_PRECONDITION_FAILED',
} as const;

export type ExportWarningCode = (typeof EXPORT_WARNINGS)[keyof typeof EXPORT_WARNINGS];
