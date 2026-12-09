import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import type { RequestContext } from '../../common/context/request-context.storage.js';
import { RequestContextStorage } from '../../common/context/request-context.storage.js';
import { ActivityLogService } from '../activity/activity-log.service.js';
import { EXPORT_WARNINGS } from './export.contracts.js';
import type { ExportJobType } from './export.contracts.js';
import type { ExportPeriodSource } from './export-source.service.js';
import { ExportSourceService } from './export-source.service.js';
import { buildJobCostCsv } from './exporters/jobcost.csv.js';
import { buildTimesheetPdf, sha256 } from './exporters/timesheet.pdf.js';
import { EXPORTS_STORAGE } from './storage-token.js';
import type { ExportsStorage } from './storage-token.js';

interface JobRow {
  id: string;
  requested_by: string;
  type: ExportJobType;
  params: Record<string, unknown>;
  period_start: string;
  period_end: string;
  status: string;
  format_version: string | null;
  source_snapshot_hash: string | null;
  warnings: string[] | null;
  error_code: string | null;
  error_detail: string | null;
  attempts: number;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}

interface FileRow {
  id: string;
  export_job_id: string;
  storage_key: string;
  file_name: string;
  content_type: string;
  size_bytes: number | null;
  sha256: string | null;
  created_at: Date;
}

export interface CreateExportDto {
  type: ExportJobType;
  periodStart: string;
  periodEnd: string;
  userId?: string | null;
  includeIncomplete?: boolean | null;
  force?: boolean | null;
}

export interface ExportJobView {
  id: string;
  type: ExportJobType;
  status: string;
  period: { start: string; end: string };
  warnings: string[];
  error_code: string | null;
  files: Array<{
    id: string;
    file_name: string;
    content_type: string;
    size_bytes: number | null;
    sha256: string | null;
  }>;
  format_version: string | null;
  created_at: Date;
}

interface EmployeeMeta {
  id: string;
  firstName: string;
  lastName: string;
  personnelNumber: string | null;
}

const EXPORT_ROLES: Record<ExportJobType, string[]> = {
  datev_lodas: ['owner'],
  datev_lug: ['owner'],
  timesheet_pdf: ['owner', 'manager', 'technician'],
  jobcost_csv: ['owner', 'manager'],
};

const DATEV_TYPES: readonly ExportJobType[] = ['datev_lodas', 'datev_lug'];

@Injectable()
export class ExportService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly source: ExportSourceService,
    @Inject(EXPORTS_STORAGE) private readonly storage: ExportsStorage,
    private readonly contextStorage: RequestContextStorage,
    private readonly activity: ActivityLogService,
  ) {}

  private context(): RequestContext {
    const ctx = this.contextStorage.get();
    if (!ctx) throw new ConflictException('Authenticated request context is required');
    return ctx;
  }

  /** Permission matrix (Arch §9): DATEV owner; PDF/CSV O/M; technician own timesheet. */
  requireExportRole(type: ExportJobType, targetUserId: string | null): RequestContext {
    const ctx = this.context();
    if (!EXPORT_ROLES[type].includes(ctx.role)) throw new ForbiddenException();
    if (
      ctx.role === 'technician'
      && (type !== 'timesheet_pdf' || targetUserId !== ctx.userId)
    ) {
      throw new ForbiddenException();
    }
    return ctx;
  }

  private validateRequest(dto: CreateExportDto, ctx: RequestContext): void {
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(dto.periodStart) || !datePattern.test(dto.periodEnd)) {
      throw new UnprocessableEntityException({ code: 'EXPORT_INVALID_PERIOD' });
    }
    if (dto.periodStart > dto.periodEnd) {
      throw new UnprocessableEntityException({ code: 'EXPORT_INVALID_PERIOD' });
    }
    if (dto.type === 'timesheet_pdf' && !dto.userId) {
      throw new UnprocessableEntityException({ code: 'EXPORT_USER_REQUIRED' });
    }
    // include_incomplete is an owner escape hatch, recorded in params (Arch §8.5).
    if (dto.includeIncomplete === true && ctx.role !== 'owner') {
      throw new ForbiddenException();
    }
  }

  private snapshotHash(
    type: ExportJobType,
    periodStart: string,
    periodEnd: string,
    userId: string | null,
    source: ExportPeriodSource,
  ): string {
    return sha256(JSON.stringify({
      type,
      period: [periodStart, periodEnd],
      userId,
      contractVersion: source.contractVersion,
      rows: source.rows,
      rates: source.rates,
      leaveRows: source.leaveRows,
    }));
  }

  private async employeesMeta(userIds: string[]): Promise<Map<string, EmployeeMeta>> {
    if (!userIds.length) return new Map();
    const { rows } = await this.pool.query<{
      id: string;
      first_name: string;
      last_name: string;
      personnel_number: string | null;
    }>(
      `SELECT id, first_name, last_name, personnel_number
       FROM users WHERE id = ANY($1::uuid[])`,
      [userIds],
    );
    return new Map(rows.map((row) => [row.id, {
      id: row.id,
      firstName: row.first_name,
      lastName: row.last_name,
      personnelNumber: row.personnel_number,
    }]));
  }

  /**
   * DATEV preconditions (Arch §8.5): personnel numbers present for every
   * employee in scope; no open time entries unless the owner passed
   * include_incomplete (recorded in params).
   */
  private assertDatevPreconditions(
    type: ExportJobType,
    userIds: string[],
    source: ExportPeriodSource,
    includeIncomplete: boolean,
  ): void {
    if (!DATEV_TYPES.includes(type)) return;
    if (userIds.length === 0) {
      throw new UnprocessableEntityException({ code: 'EXPORT_PRECONDITION_FAILED' });
    }
    if (source.rows.some((row) => row.endedAt === null) && !includeIncomplete) {
      throw new UnprocessableEntityException({ code: EXPORT_WARNINGS.PRECONDITION_FAILED });
    }
  }

  async create(dto: CreateExportDto): Promise<{ id: string; status: string; reused: boolean }> {
    const ctx = this.context();
    const targetUserId = dto.type === 'timesheet_pdf' ? dto.userId ?? ctx.userId : dto.userId ?? null;
    this.requireExportRole(dto.type, targetUserId);
    this.validateRequest(dto, ctx);

    if (DATEV_TYPES.includes(dto.type) && dto.includeIncomplete !== true) {
      // Precondition probe before enqueueing: personnel numbers are Task 3
      // (Dev1) master data; open entries come from the source contract.
      const probe = await this.source.load({
        periodStart: dto.periodStart,
        periodEnd: dto.periodEnd,
        timezone: 'Europe/Berlin',
        userId: targetUserId,
      });
      const userIds = [...new Set(probe.rows.map((row) => row.userId))];
      if (userIds.length > 0) {
        const meta = await this.employeesMeta(userIds);
        if (userIds.some((userId) => meta.get(userId)?.personnelNumber == null)) {
          throw new UnprocessableEntityException({ code: 'EXPORT_MISSING_PERSONNEL_NUMBER' });
        }
      }
      this.assertDatevPreconditions(dto.type, userIds, probe, false);
    }

    // Idempotent regeneration (Arch §8.5): an identical qualified request
    // (type, period, user, source snapshot) reuses the succeeded job.
    const reuse = await this.findReusableJob(dto, targetUserId);
    if (reuse) return { id: reuse, status: 'succeeded', reused: true };

    const id = await this.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO export_jobs
          (requested_by, type, params, period_start, period_end, status, format_version)
         VALUES ($1, $2, $3::jsonb, $4::date, $5::date, 'queued', 'v1')
         RETURNING id`,
        [
          ctx.userId,
          dto.type,
          JSON.stringify({
            userId: targetUserId,
            includeIncomplete: dto.includeIncomplete ?? false,
            force: dto.force ?? false,
          }),
          dto.periodStart,
          dto.periodEnd,
        ],
      );
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
         VALUES ($1, $2, 'export.requested', 'export_job', $3, $4::jsonb)`,
        [ctx.userId, ctx.role, rows[0].id, JSON.stringify({
          type: dto.type,
          period: [dto.periodStart, dto.periodEnd],
          userId: targetUserId,
          includeIncomplete: dto.includeIncomplete ?? false,
        })],
      );
      await client.query(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
         VALUES ('export.requested', 'export_job', $1, $2::jsonb)`,
        [rows[0].id, JSON.stringify({ jobId: rows[0].id, type: dto.type })],
      );
      return rows[0].id;
    });
    return { id, status: 'queued', reused: false };
  }

  /** Same qualified request reuses a succeeded job unless force. */
  private async findReusableJob(dto: CreateExportDto, targetUserId: string | null): Promise<string | null> {
    if (dto.force) return null;
    const source = await this.source.load({
      periodStart: dto.periodStart,
      periodEnd: dto.periodEnd,
      timezone: 'Europe/Berlin',
      userId: targetUserId,
    });
    const hash = this.snapshotHash(dto.type, dto.periodStart, dto.periodEnd, targetUserId, source);
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM export_jobs
       WHERE type = $1 AND status = 'succeeded'
         AND period_start = $2::date AND period_end = $3::date
         AND source_snapshot_hash = $4
       ORDER BY finished_at DESC NULLS LAST LIMIT 1`,
      [dto.type, dto.periodStart, dto.periodEnd, hash],
    );
    return rows[0]?.id ?? null;
  }

  /** Worker entry point: generate one job run. */
  async process(jobId: string): Promise<void> {
    const job = await this.jobRow(jobId);
    const params = job.params as {
      userId?: string | null;
      includeIncomplete?: boolean;
      force?: boolean;
    };
    await this.pool.query(
      `UPDATE export_jobs
       SET status = 'running', started_at = COALESCE(started_at, now()), attempts = attempts + 1
       WHERE id = $1`,
      [jobId],
    );

    try {
      const source = await this.source.load({
        periodStart: job.period_start,
        periodEnd: job.period_end,
        timezone: 'Europe/Berlin',
        userId: params.userId ?? null,
      });
      const hash = this.snapshotHash(job.type, job.period_start, job.period_end, params.userId ?? null, source);
      const warnings: string[] = [];
      const generated = await this.generate(job, source, params, warnings);

      const storageKey = this.storageKeyFor(job, hash, generated.fileName);
      await this.storage.put({ storageKey, body: generated.content, contentType: generated.contentType });

      await this.transaction(async (client) => {
        await client.query(
          `INSERT INTO export_files (export_job_id, storage_key, file_name, content_type, size_bytes, sha256)
           SELECT $1, $2, $3, $4, $5, $6
           WHERE NOT EXISTS (
             SELECT 1 FROM export_files WHERE export_job_id = $1 AND storage_key = $2
           )`,
          [
            jobId,
            storageKey,
            generated.fileName,
            generated.contentType,
            generated.content.byteLength,
            sha256(generated.content.toString('utf8')),
          ],
        );
        await client.query(
          `UPDATE export_jobs
           SET status = 'succeeded', finished_at = now(), source_snapshot_hash = $2,
               warnings = $3::jsonb, error_code = NULL
           WHERE id = $1`,
          [jobId, hash, JSON.stringify(warnings)],
        );

        // Timesheet workflow (Arch §8.5): every PDF generation creates a new
        // revision and supersedes the previous one — new corrections produce
        // a new revision.
        if (job.type === 'timesheet_pdf' && typeof params.userId === 'string') {
          const fileRow = await client.query<{ id: string }>(
            `SELECT id FROM export_files
             WHERE export_job_id = $1 AND storage_key = $2
             ORDER BY created_at DESC LIMIT 1`,
            [jobId, storageKey],
          );
          const periodMonth = `${job.period_start.slice(0, 7)}-01`;
          const revisionRow = await client.query<{ next: number; previous: string | null }>(
            `SELECT COALESCE(MAX(revision), 0) + 1 AS next,
                    (SELECT id FROM timesheets
                     WHERE user_id = $1 AND period_month = $2::date
                     ORDER BY revision DESC LIMIT 1) AS previous
             FROM timesheets WHERE user_id = $1 AND period_month = $2::date`,
            [params.userId, periodMonth],
          );
          const revision = Number(revisionRow.rows[0]?.next ?? 1);
          await client.query(
            `UPDATE timesheets
             SET status = 'superseded'
             WHERE user_id = $1 AND period_month = $2::date
               AND status <> 'superseded'`,
            [params.userId, periodMonth],
          );
          await client.query(
            `INSERT INTO timesheets
              (user_id, period_month, status, revision, export_file_id,
               document_sha256, generated_at, supersedes_id)
             VALUES ($1, $2::date, 'generated', $3, $4, $5, now(), $6)`,
            [
              params.userId,
              periodMonth,
              revision,
              fileRow.rows[0]?.id ?? null,
              sha256(generated.content.toString('utf8')),
              revisionRow.rows[0]?.previous ?? null,
            ],
          );
        }
        await client.query(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
           VALUES ('export.completed', 'export_job', $1, $2::jsonb)`,
          [jobId, JSON.stringify({ jobId })],
        );
        await client.query(
          `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
           VALUES (NULL, 'system', 'export.generated', 'export_job', $1, $2::jsonb)`,
          [jobId, JSON.stringify({ storageKey, warnings })],
        );
      });
      this.activity.info({
        code: 'EXPORT_COMPLETED',
        message: `Export job ${job.type} for ${job.period_start}–${job.period_end} succeeded${warnings.length ? ` with ${warnings.length} warning(s)` : ''}`,
        userId: job.requested_by ?? null,
        context: { jobId, type: job.type, period: [job.period_start, job.period_end], warnings },
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const code = (error as { code?: string })?.code ?? 'EXPORT_GENERATION_FAILED';
      await this.transaction(async (client) => {
        await client.query(
          `UPDATE export_jobs
           SET status = 'failed', finished_at = now(), error_code = $2, error_detail = $3
           WHERE id = $1`,
          [jobId, code, detail],
        );
        await client.query(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
           VALUES ('export.failed', 'export_job', $1, $2::jsonb)`,
          [jobId, JSON.stringify({ jobId, errorCode: code })],
        );
      });
      this.activity.error({
        code: 'EXPORT_FAILED',
        message: `Export job ${job.type} failed: ${detail}`,
        stack: error instanceof Error ? error.stack ?? null : null,
        userId: job.requested_by ?? null,
        context: { jobId, type: job.type, period: [job.period_start, job.period_end], errorCode: code },
      });
      throw error;
    }
  }

  private storageKeyFor(job: JobRow, hash: string, fileName: string): string {
    // Server-generated keys only (Arch §10); hash-scoped for idempotent reruns.
    return `exports/${job.type}/${hash}/${fileName}`;
  }

  private async generate(
    job: JobRow,
    source: ExportPeriodSource,
    params: { userId?: string | null },
    warnings: string[],
  ): Promise<{ content: Buffer; fileName: string; contentType: string }> {
    if (job.type === 'jobcost_csv') {
      const result = buildJobCostCsv({
        periodStart: job.period_start,
        periodEnd: job.period_end,
        rows: source.rows,
        rates: source.rates,
        clippedSecondsByEntry: secondsByEntry(source.rows),
        materials: undefined,
      });
      warnings.push(...result.warnings);
      return {
        content: Buffer.from(result.content, 'utf8'),
        fileName: result.fileName,
        contentType: result.contentType,
      };
    }

    if (job.type === 'timesheet_pdf') {
      if (!params.userId) {
        throw new UnprocessableEntityException({ code: 'EXPORT_USER_REQUIRED' });
      }
      const [employee, settings] = await Promise.all([
        this.employeesMetaReal([params.userId]),
        this.companyAndTargetSettings(params.userId),
      ]);
      const employeeMeta = employee.get(params.userId);
      const result = await buildTimesheetPdf({
        employeeName: employeeMeta ? `${employeeMeta.firstName} ${employeeMeta.lastName}` : params.userId,
        personnelNumber: employeeMeta?.personnelNumber ?? null,
        userId: params.userId,
        periodStart: job.period_start,
        periodEnd: job.period_end,
        timezone: settings.timezone,
        dailyTargetMinutes: settings.dailyTargetMinutes,
        rows: source.rows,
        // AC-E2: rows that replace a corrected original are marked.
        correctedEntryIds: new Set(source.correctedEntryIds),
        leaveRows: source.leaveRows,
      });
      return {
        content: result.buffer,
        fileName: result.fileName,
        contentType: 'application/pdf',
      };
    }

    // Adapter interface + data assembly exist; the byte layout awaits DATEV
    // specs (PRD Q1) and provider verification before production payloads.
    throw new UnprocessableEntityException({ code: 'EXPORT_DATEV_SPECS_PENDING' });
  }

  /** Company-local timezone (singleton settings) and the employee's target. */
  private async companyAndTargetSettings(
    userId: string,
  ): Promise<{ timezone: string; dailyTargetMinutes: number }> {
    const { rows } = await this.pool.query<{
      timezone: string;
      daily_target_minutes: number | null;
    }>(
      `SELECT o.timezone, u.daily_target_minutes
       FROM company_settings o
       CROSS JOIN users u
       WHERE ${organizationPredicate('o.organization_id')}
         AND u.organization_id = o.organization_id
         AND u.id = $1`,
      [userId],
    );
    return {
      timezone: rows[0]?.timezone ?? 'Europe/Berlin',
      dailyTargetMinutes: rows[0]?.daily_target_minutes ?? 480,
    };
  }

  private async employeesMetaReal(userIds: string[]): Promise<Map<string, EmployeeMeta>> {
    if (!userIds.length) return new Map();
    const { rows } = await this.pool.query<{
      id: string;
      first_name: string;
      last_name: string;
      personnel_number: string | null;
    }>(
      `SELECT id, first_name, last_name, personnel_number
       FROM users WHERE id = ANY($1::uuid[])`,
      [userIds],
    );
    return new Map(rows.map((row) => [row.id, {
      id: row.id,
      firstName: row.first_name,
      lastName: row.last_name,
      personnelNumber: row.personnel_number,
    }]));
  }

  async get(jobId: string): Promise<ExportJobView> {
    const ctx = this.context();
    const job = await this.jobRow(jobId);
    if (ctx.role === 'technician' && job.requested_by !== ctx.userId) {
      throw new NotFoundException();
    }
    const { rows: files } = await this.pool.query<FileRow>(
      `SELECT id, export_job_id, storage_key, file_name, content_type, size_bytes, sha256, created_at
       FROM export_files WHERE export_job_id = $1 ORDER BY created_at`,
      [jobId],
    );
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      period: { start: job.period_start, end: job.period_end },
      warnings: job.warnings ?? [],
      error_code: job.error_code,
      files: files.map((file) => ({
        id: file.id,
        file_name: file.file_name,
        content_type: file.content_type,
        size_bytes: file.size_bytes,
        sha256: file.sha256,
      })),
      format_version: job.format_version,
      created_at: job.created_at,
    };
  }

  async list(limit = 50): Promise<ExportJobView[]> {
    const ctx = this.context();
    const scoped = ctx.role === 'technician';
    const { rows } = await this.pool.query<JobRow>(
      `SELECT id, requested_by, type, params, period_start, period_end, status,
              format_version, source_snapshot_hash, warnings, error_code, error_detail,
              attempts, created_at, started_at, finished_at
       FROM export_jobs
       WHERE ($2::boolean = false OR requested_by = $3)
       ORDER BY created_at DESC LIMIT $1`,
      [limit, scoped, ctx.userId],
    );
    return rows.map((job) => ({
      id: job.id,
      type: job.type,
      status: job.status,
      period: { start: job.period_start, end: job.period_end },
      warnings: job.warnings ?? [],
      error_code: job.error_code,
      files: [],
      format_version: job.format_version,
      created_at: job.created_at,
    }));
  }

  /** Signed 5-minute download URL; create/download audited (Arch §8.5). */
  async downloadUrl(jobId: string): Promise<{ url: string; expiresIn: number }> {
    const ctx = this.context();
    const job = await this.jobRow(jobId);
    const targetUserId = typeof job.params.userId === 'string' ? job.params.userId : '';
    if (
      ctx.role === 'technician'
      && (job.type !== 'timesheet_pdf'
        || (targetUserId && targetUserId !== ctx.userId)
        || job.requested_by !== ctx.userId)
    ) {
      throw new ForbiddenException();
    }
    const { rows: files } = await this.pool.query<FileRow>(
      `SELECT id, export_job_id, storage_key, file_name, content_type, size_bytes, sha256, created_at
       FROM export_files WHERE export_job_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [jobId],
    );
    if (!files[0]) throw new NotFoundException({ code: 'EXPORT_FILE_NOT_FOUND' });

    await this.pool.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id)
       VALUES ($1, $2, 'export.downloaded', 'export_job', $3)`,
      [ctx.userId, ctx.role, jobId],
    );
    const url = await this.storage.signGet(files[0].storage_key, 300);
    return { url, expiresIn: 300 };
  }

  /** §15: GET /timesheets — technicians see own, manager/owner any (v1 contract addition). */
  async listTimesheets(): Promise<Array<Record<string, unknown>>> {
    const ctx = this.context();
    const scoped = ctx.role === 'technician';
    const { rows } = await this.pool.query(
      `SELECT t.id, t.user_id, u.first_name, u.last_name, t.period_month,
              t.status, t.revision, t.document_sha256, t.generated_at,
              t.employee_confirmed_at, t.finalized_at, t.supersedes_id
       FROM timesheets t
       JOIN users u ON u.id = t.user_id
       WHERE ($1::boolean = false OR t.user_id = $2)
       ORDER BY t.period_month DESC, t.revision DESC
       LIMIT 200`,
      [scoped, ctx.userId],
    );
    return rows;
  }

  /** §15: POST /timesheets/:id/confirm — employee confirms own generated timesheet. */
  async confirmTimesheet(id: string): Promise<Record<string, unknown>> {
    const ctx = this.context();
    if (ctx.role === 'technician') {
      // Own-row rule; others invisible (404).
      const ownerRows = await this.pool.query<{ user_id: string }>(
        `SELECT user_id FROM timesheets WHERE id = $1`,
        [id],
      );
      if (!ownerRows.rows[0] || ownerRows.rows[0].user_id !== ctx.userId) {
        throw new NotFoundException();
      }
    }
    const { rows } = await this.pool.query<Record<string, unknown>>(
      `UPDATE timesheets
       SET status = 'employee_confirmed', employee_confirmed_at = now()
       WHERE id = $1 AND status = 'generated'
       RETURNING id, user_id, period_month, status, revision,
                 employee_confirmed_at`,
      [id],
    );
    if (!rows[0]) {
      throw new ConflictException({ code: 'EXPORT_TIMESHEET_NOT_CONFIRMABLE' });
    }
    await this.pool.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
       VALUES ($1, $2, 'timesheet.confirmed', 'timesheet', $3, $4::jsonb)`,
      [ctx.userId, ctx.role, id, JSON.stringify({ revision: rows[0].revision })],
    );
    return rows[0];
  }

  /** §15: POST /timesheets/:id/finalize — manager/owner finalize a confirmed timesheet. */
  async finalizeTimesheet(id: string): Promise<Record<string, unknown>> {
    const ctx = this.context();
    const { rows } = await this.pool.query<Record<string, unknown>>(
      `UPDATE timesheets
       SET status = 'finalized', finalized_by = $2, finalized_at = now()
       WHERE id = $1 AND status = 'employee_confirmed'
       RETURNING id, user_id, period_month, status, revision, finalized_at`,
      [id, ctx.userId],
    );
    if (!rows[0]) {
      throw new ConflictException({ code: 'EXPORT_TIMESHEET_NOT_FINALIZABLE' });
    }
    await this.pool.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
       VALUES ($1, $2, 'timesheet.finalized', 'timesheet', $3, $4::jsonb)`,
      [ctx.userId, ctx.role, id, JSON.stringify(rows[0])],
    );
    await this.pool.query(
      `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
       VALUES ('timesheet.finalized', 'timesheet', $1, $2::jsonb)`,
      [id, JSON.stringify({ timesheetId: id, userId: rows[0].user_id })],
    );
    return rows[0];
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const value = await work(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async jobRow(jobId: string): Promise<JobRow> {
    const { rows } = await this.pool.query<JobRow>(
      `SELECT id, requested_by, type, params, period_start, period_end, status,
              format_version, source_snapshot_hash, warnings, error_code, error_detail,
              attempts, created_at, started_at, finished_at
       FROM export_jobs WHERE id = $1`,
      [jobId],
    );
    if (!rows[0]) throw new NotFoundException({ code: 'EXPORT_JOB_NOT_FOUND' });
    return rows[0];
  }
}

function secondsByEntry(rows: Array<{ entryId: string; durationSeconds: number | null }>): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.entryId, row.durationSeconds ?? 0);
  }
  return map;
}

export { EXPORT_WARNINGS };
