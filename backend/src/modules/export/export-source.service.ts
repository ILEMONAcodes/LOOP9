import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import {
  EXPORT_SOURCE_CONTRACT_VERSION,
  type LeaveRow,
  type MaterialCostRow,
  type RateRow,
  type TimeSummaryRow,
} from './export.contracts.js';
import { companyLocalDayWindow } from './local-date.utils.js';

interface TimeEntryDbRow {
  id: string;
  user_id: string;
  shift_id: string;
  type: string;
  project_id: string | null;
  project_name: string | null;
  started_at: Date | string;
  ended_at: Date | string | null;
  duration_seconds: number | null;
  is_verified_onsite: boolean;
  supersedes_id: string | null;
}

interface RateDbRow {
  user_id: string;
  labor_rate_per_hour: string | null;
  travel_rate_per_hour: string | null;
  valid_from: Date | string;
  valid_to: Date | string | null;
}

interface LeaveDbRow {
  user_id: string;
  id: string;
  type: string;
  day: Date | string;
  part: string;
  days_requested: string;
  status: string;
}

export interface ExportPeriodSource {
  contractVersion: typeof EXPORT_SOURCE_CONTRACT_VERSION;
  rows: TimeSummaryRow[];
  rates: RateRow[];
  leaveRows: LeaveRow[];
  /** Undefined until Materials has an owner (PRD Q2). */
  materials: MaterialCostRow[] | undefined;
  materialsAvailable: boolean;
  /** Active rows that replace a corrected original (AC-E2 marks them). */
  correctedEntryIds: string[];
}

/**
 * C9 read-contract implementation (ARCHITECTURE §8.5 versioned `v1`).
 * Segments are included when they overlap the company-local period days and
 * are clipped at the company-local period boundaries.
 */
@Injectable()
export class ExportSourceService {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async load(
    params: {
      periodStart: string;
      periodEnd: string;
      timezone: string;
      userId?: string | null;
    },
  ): Promise<ExportPeriodSource> {
    const { startUtc, endUtc } = companyLocalDayWindow(params.periodStart, params.timezone, params.periodEnd);
    const rows = await this.timeSummaryRows(params, startUtc, endUtc);
    const rates = await this.rateRows(params.periodStart, params.periodEnd);
    const leaveRows = await this.leaveRows(params.periodStart, params.periodEnd);
    // Materials: source pending the ownership decision (PRD Q2). Kept as an
    // explicit contract gap — never silently omitted from exports.
    const materials: MaterialCostRow[] | undefined = undefined;

    return {
      contractVersion: EXPORT_SOURCE_CONTRACT_VERSION,
      rows,
      rates,
      leaveRows,
      materials,
      materialsAvailable: false,
      correctedEntryIds: rows
        .filter((row) => (row as { supersedesId?: string | null }).supersedesId ?? null)
        .map((row) => row.entryId),
    };
  }

  private async timeSummaryRows(
    params: { userId?: string | null },
    startUtc: Date,
    endUtc: Date,
  ): Promise<TimeSummaryRow[]> {
    const values: unknown[] = [startUtc.toISOString(), endUtc.toISOString()];
    if (params.userId) values.push(params.userId);
    const scope = params.userId ? `AND e.user_id = $3` : '';
    const { rows } = await this.pool.query<TimeEntryDbRow>(
      `SELECT e.id, e.user_id, e.shift_id, e.type, e.project_id, p.name AS project_name,
              e.started_at, e.ended_at, e.duration_seconds, e.is_verified_onsite,
              e.supersedes_id
       FROM time_entries e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN projects p ON p.id = e.project_id
       WHERE e.status = 'active'
         AND e.started_at < $2
         AND (e.ended_at IS NULL OR e.ended_at > $1)
         ${scope}
       ORDER BY e.user_id, e.started_at, e.id`,
      values,
    );
    return rows.map((row) => ({
      entryId: row.id,
      userId: row.user_id,
      shiftId: row.shift_id,
      type: row.type,
      projectId: row.project_id,
      projectName: row.project_name,
      startedAt: new Date(row.started_at).toISOString(),
      endedAt: row.ended_at === null ? null : new Date(row.ended_at).toISOString(),
      durationSeconds: row.duration_seconds,
      isVerifiedOnsite: row.is_verified_onsite,
      supersedesId: row.supersedes_id ?? null,
      status: 'active' as const,
    }));
  }

  private async rateRows(periodStart: string, periodEnd: string): Promise<RateRow[]> {
    const { rows } = await this.pool.query<RateDbRow>(
      `SELECT r.user_id, r.labor_rate_per_hour, r.travel_rate_per_hour,
              r.valid_from, r.valid_to
       FROM user_cost_rates r
       WHERE (r.valid_to IS NULL OR r.valid_to >= $1)
         AND r.valid_from <= $2
       GROUP BY r.id
       ORDER BY r.user_id, r.valid_from`,
      [periodStart, periodEnd],
    );
    return rows.map((row) => ({
      userId: row.user_id,
      laborRatePerHour: row.labor_rate_per_hour,
      travelRatePerHour: row.travel_rate_per_hour,
      validFrom: String(row.valid_from),
      validTo: row.valid_to === null ? null : String(row.valid_to),
    }));
  }

  private async leaveRows(periodStart: string, periodEnd: string): Promise<LeaveRow[]> {
    // Task 9 (Dev3) owns the leave schema; until it exists there are no rows.
    const { rows: presence } = await this.pool.query<{ has_leave: boolean }>(
      `SELECT to_regclass('public.leave_day_allocations') IS NOT NULL AS has_leave`,
    );
    if (!presence[0]?.has_leave) return [];

    const { rows } = await this.pool.query<LeaveDbRow>(
      `SELECT a.user_id, lr.id, lr.type, a.day, a.part, lr.days_requested, lr.status
       FROM leave_day_allocations a
       JOIN leave_requests lr ON lr.id = a.leave_request_id
       WHERE a.released_at IS NULL
         AND a.day >= $1 AND a.day <= $2
       ORDER BY a.user_id, a.day, a.part`,
      [periodStart, periodEnd],
    );
    return rows.map((row) => ({
      userId: row.user_id,
      requestId: row.id,
      type: row.type,
      day: String(row.day).slice(0, 10),
      part: row.part,
      days: row.days_requested,
      status: row.status,
    }));
  }
}
