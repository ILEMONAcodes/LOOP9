import { ValidationPipe } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../src/database/database.constants.js';
import { RequestContextInterceptor } from '../src/common/context/request-context.interceptor.js';
import { RequestContextStorage } from '../src/common/context/request-context.storage.js';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { ExportController } from '../src/modules/export/export.controller.js';
import { ExportService } from '../src/modules/export/export.service.js';
import { ExportSourceService } from '../src/modules/export/export-source.service.js';
import { ActivityLogService } from '../src/modules/activity/activity-log.service.js';
import { EXPORTS_STORAGE, type ExportsStorage } from '../src/modules/export/storage-token.js';

const JWT_SECRET = 'export-e2e-only-secret-with-more-than-32-characters';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const MANAGER_ID = '22222222-2222-4222-8222-222222222222';
const TECHNOLOGY_ID = '33333333-3333-4333-8333-333333333333';

type QueryResult = { rows: Record<string, any>[]; rowCount: number };

interface FakeJob {
  id: string;
  requested_by: string;
  type: string;
  params: Record<string, unknown>;
  period_start: string;
  period_end: string;
  status: string;
  format_version: string | null;
  source_snapshot_hash: string | null;
  warnings: string[] | null;
  error_code: string | null;
  created_at: Date;
}

class FakeExportStorage implements ExportsStorage {
  puts: Array<{ storageKey: string; contentType: string }> = [];
  throwCode: string | null = null;

  async put(request: { storageKey: string; contentType: string }): Promise<void> {
    if (this.throwCode) {
      const error = new Error('unavailable') as Error & { code?: string };
      error.code = this.throwCode;
      throw error;
    }
    this.puts.push({ storageKey: request.storageKey, contentType: request.contentType });
  }

  async signGet(storageKey: string): Promise<string> {
    if (this.throwCode) {
      const error = new Error('unavailable') as Error & { code?: string };
      error.code = this.throwCode;
      throw error;
    }
    return `https://signed.test/${storageKey}`;
  }
}

class FakeExportDatabase {
  jobs: FakeJob[] = [];
  files: Array<Record<string, unknown>> = [];
  auditActions: string[] = [];
  outboxEvents: string[] = [];
  timesheets: Array<Record<string, unknown>> = [];

  timeEntries: Array<Record<string, unknown>> = [];
  costRates: Array<Record<string, unknown>> = [];
  users: Array<{ id: string; first_name: string; last_name: string; personnel_number: string | null }> = [
    { id: TECHNOLOGY_ID, first_name: 'Tech', last_name: 'One', personnel_number: '1234' },
  ];

  private sequence = 0;

  async connect(): Promise<PoolClient> {
    return this as unknown as PoolClient;
  }

  release(): void {}

  reset(): void {
    this.jobs = [];
    this.files = [];
    this.auditActions = [];
    this.outboxEvents = [];
    this.timeEntries = [];
    this.costRates = [];
    this.timesheets = [];
  }

  async query(text: string, values: unknown[] = []): Promise<QueryResult> {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase();
    const [first] = values;

    if (/^(begin|commit|rollback)$/.test(sql) || sql.startsWith('select set_config') || sql === 'set local role app_tenant') return this.result();

    if (sql.startsWith('insert into export_jobs')) {
      const job: FakeJob = {
        id: this.id(),
        requested_by: String(values[0]),
        type: String(values[1]),
        params: JSON.parse(String(values[2])),
        period_start: String(values[3]),
        period_end: String(values[4]),
        status: 'queued',
        format_version: 'v1',
        source_snapshot_hash: null,
        warnings: null,
        error_code: null,
        created_at: new Date(),
      };
      this.jobs.push(job);
      return this.result([{ id: job.id }]);
    }
    if (sql.startsWith('select id from export_jobs')) {
      const reuseUserId = typeof values[4] === 'string' ? values[4] : null;
      const reuse = this.jobs.find((job) =>
        job.type === String(values[0])
        && job.status === 'succeeded'
        && job.period_start === String(values[1])
        && job.period_end === String(values[2])
        && job.source_snapshot_hash === String(values[3])
        && (reuseUserId === null || String(job.params.userId ?? '') === reuseUserId));
      return this.result(reuse ? [{ id: reuse.id }] : []);
    }
    if (sql.startsWith('select id, requested_by') && sql.includes('from export_jobs') && sql.includes('where id = $1')) {
      const job = this.jobs.find((row) => row.id === String(first));
      // ExportService.process reads job.params as the parsed object.
      return this.result(job ? [{ ...job }] : []);
    }
    if (sql.startsWith('select id, requested_by') && sql.includes('where ($2::boolean = false or requested_by = $3)')) {
      const scoped = Boolean(values[1]);
      const owner = String(values[2]);
      return this.result(this.jobs
        .filter((job) => !scoped || job.requested_by === owner)
        .slice(0, Number(values[0]))
        .map((job) => ({
          ...job,
          params: JSON.stringify(job.params),
        })));
    }
    if (sql.includes("status = 'running'")) {
      const job = this.jobs.find((row) => row.id === String(first));
      if (job) job.status = 'running';
      return this.result();
    }
    if (sql.includes("source_snapshot_hash = $2") && sql.includes("status = 'succeeded'")) {
      const job = this.jobs.find((row) => row.id === String(first));
      if (job) {
        job.status = 'succeeded';
        job.source_snapshot_hash = String(values[1]);
        job.warnings = JSON.parse(String(values[2])) as string[];
        job.error_code = null;
      }
      return this.result();
    }
    if (sql.includes("status = 'failed'")) {
      const job = this.jobs.find((row) => row.id === String(first));
      if (job) {
        job.status = 'failed';
        job.error_code = String(values[1]);
      }
      return this.result();
    }

    if (sql.startsWith('insert into export_files')) {
      this.files.push({
        id: this.id(),
        export_job_id: String(values[0]),
        storage_key: String(values[1]),
        file_name: String(values[2]),
        content_type: String(values[3]),
        size_bytes: Number(values[4]),
        sha256: String(values[5]),
        created_at: new Date(),
      });
      return this.result();
    }
    if (sql.startsWith('select id, export_job_id, storage_key')) {
      const jobFiles = this.files.filter((file) =>
        String(values[1] ?? '') === ''
          ? file.export_job_id === String(first)
          : file.storage_key === String(values[1]));
      const scoped = values[1] === undefined
        ? this.files.filter((file) => file.export_job_id === String(first))
        : scopedFor(sql, this.files, values);
      return this.result([...(jobFiles.length ? jobFiles : scoped)].slice(0, Number(values[0]) || 1)
        ? jobFiles : [],
      );
    }

    if (sql.startsWith('insert into audit_log')) {
      // Actions appear as SQL literals in some inserts, as params in others.
      const match = sql.match(/'(export\.[a-z]+|timesheet\.[a-z]+)'/);
      const action = match
        ? match[1]
        : (values && typeof values[2] === 'string' && values[2].includes('.'))
          ? values[2]
          : 'export.requested';
      this.auditActions.push(action);
      return this.result();
    }
    if (sql.startsWith('insert into outbox_events')) {
      const match = sql.match(/'(export\.[a-z]+|timesheet\.[a-z]+)'/);
      const event = match
        ? match[1]
        : (values && typeof values[0] === 'string' && values[0].includes('.'))
          ? values[0]
          : 'export.requested';
      this.outboxEvents.push(event);
      return this.result();
    }

    if (sql.startsWith('select coalesce(max(revision)')) {
      const user = String(values[0]);
      const month = String(values[1]).slice(0, 10);
      const rows = this.timesheets.filter(
        (t) => t.user_id === user && String(t.period_month).slice(0, 10) === month,
      );
      const previous = rows
        .sort((a, b) => Number(b.revision) - Number(a.revision))[0];
      const maxRevision = rows.reduce((max, row) => Math.max(max, Number(row.revision)), 0);
      return this.result([{ next: maxRevision + 1, previous: previous?.id ?? null }]);
    }
    if (sql.includes('daily_target_minutes')) {
      return this.result([{ timezone: 'Europe/Berlin', daily_target_minutes: 480 }]);
    }
    if (sql.startsWith("update timesheets set status = 'superseded'")) {
      const user = String(values[0]);
      const month = String(values[1]).slice(0, 10);
      for (const t of this.timesheets) {
        if (
          t.user_id === user &&
          String(t.period_month).slice(0, 10) === month &&
          t.status !== 'superseded'
        ) {
          t.status = 'superseded';
        }
      }
      return this.result();
    }
    if (sql.startsWith('select id from export_files where export_job_id')) {
      const jobFiles = this.files.filter(
        (file) =>
          file.export_job_id === String(values[0]) &&
          file.storage_key === String(values[1]),
      );
      const latest = jobFiles.at(-1);
      return this.result(latest ? [{ id: latest.id }] : []);
    }
    if (sql.startsWith('insert into timesheets')) {
      // VALUES ($1 user, $2 period, 'generated' literal, $3 revision, $4 file,
      // $5 sha, now(), $6 supersedes_id).
      const sheet = {
        id: this.id(),
        user_id: String(values[0]),
        period_month: String(values[1]),
        status: 'generated',
        revision: Number(values[2]),
        export_file_id: values[3] ?? null,
        document_sha256: values[4] ?? null,
        generated_at: new Date(),
        supersedes_id: values[5] ?? null,
      };
      this.timesheets.push(sheet);
      return this.result();
    }
    if (sql.startsWith('select t.id, t.user_id, u.first_name')) {
      const scoped = Boolean(values[1]);
      const owner = String(values[2]);
      return this.result(
        this.timesheets
          .filter((t) => !scoped || t.user_id === owner)
          .map((t) => ({ ...t, first_name: 'Tech', last_name: 'One' })),
      );
    }
    if (sql.startsWith('select user_id from timesheets where id')) {
      const sheet = this.timesheets.find((t) => t.id === String(first));
      return this.result(sheet ? [{ user_id: sheet.user_id }] : []);
    }
    if (
      sql.startsWith("update timesheets set status = 'employee_confirmed'") ||
      sql.startsWith("update timesheets set status = 'finalized'")
    ) {
      const isConfirm = sql.startsWith("update timesheets set status = 'employee_confirmed'");
      const sheet = this.timesheets.find((t) => t.id === String(first));
      if (!sheet) return this.result();
      const required = isConfirm ? 'generated' : 'employee_confirmed';
      if (sheet.status !== required) return this.result();
      sheet.status = isConfirm ? 'employee_confirmed' : 'finalized';
      if (isConfirm) sheet.employee_confirmed_at = new Date();
      else sheet.finalized_at = new Date();
      return this.result([
        {
          id: sheet.id,
          user_id: sheet.user_id,
          period_month: sheet.period_month,
          status: sheet.status,
          revision: sheet.revision,
        },
      ]);
    }

    if (sql.includes('from time_entries e')) {
      return this.result(this.timeEntries.map((row) => ({ ...row })));
    }
    if (sql.includes('from user_cost_rates r')) {
      return this.result(this.costRates.map((row) => ({ ...row })));
    }
    if (sql.includes('to_regclass')) {
      return this.result([{ has_leave: false }]);
    }
    if (sql.includes('from users')) {
      return this.result(this.users
        .filter((user) => values[0] === undefined
          || (Array.isArray(values[0]) ? values[0].includes(user.id) : true))
        .map((user) => ({ ...user })));
    }

    throw new Error(`Unhandled fake database query: ${sql}`);
  }

  private result(rows: Record<string, any>[] = []): QueryResult {
    return { rows, rowCount: rows.length };
  }

  private id(): string {
    const hex = (++this.sequence).toString(16).padStart(12, '0');
    return `00000000-0000-4000-8000-${hex}`;
  }
}

function scopedFor(_sql: string, files: Array<Record<string, unknown>>, values: unknown[]): Array<Record<string, unknown>> {
  return files.filter((file) => file.export_job_id === String(values[0]));
}

describe('Export services E2E (Task 5)', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;
  const database = new FakeExportDatabase();
  const storage = new FakeExportStorage();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [ExportController],
      providers: [
        ExportService,
        ExportSourceService,
        { provide: ActivityLogService, useValue: { info: () => undefined, error: () => undefined } },
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        RequestContextStorage,
        { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: DATABASE_POOL, useValue: database as unknown as Pool },
        { provide: EXPORTS_STORAGE, useValue: storage },
      ],
    }).compile();

    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    jwt = app.get(JwtService);
  });

  beforeEach(() => {
    storage.puts = [];
    storage.throwCode = null;
    database.reset();
    database.timeEntries = [
      {
        id: '02323ba0-0000-4000-8000-000000000001',
        user_id: TECHNOLOGY_ID,
        shift_id: '02323ba0-0000-4000-8000-00000000000a',
        type: 'work',
        project_id: '02323ba0-0000-4000-8000-00000000000b',
        project_name: 'Site A',
        started_at: new Date('2026-03-02T08:00:00.000Z'),
        ended_at: new Date('2026-03-02T16:00:00.000Z'),
        duration_seconds: 28_800,
        is_verified_onsite: true,
      },
    ];
    database.costRates = [{
      user_id: TECHNOLOGY_ID,
      labor_rate_per_hour: '45.50',
      travel_rate_per_hour: '30.00',
      valid_from: '2026-01-01',
      valid_to: null,
    }];
  });

  afterAll(async () => {
    await app?.close();
  });

  async function token(userId: string, role: 'owner' | 'manager' | 'technician'): Promise<string> {
    return jwt.sign(
      { sub: userId, sid: `export-session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '5m', algorithm: 'HS256' },
    );
  }

  async function create(role: 'owner' | 'manager' | 'technician', payload: Record<string, unknown>, userId: string) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/exports',
      headers: { authorization: `Bearer ${await token(userId, role)}` },
      payload,
    });
  }

  it('creates a queued CSV job in one transaction (audit + outbox)', async () => {
    const response = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);

    expect(response.statusCode).toBe(202);
    const body = response.json();
    expect(body.status).toBe('queued');
    expect(database.jobs).toHaveLength(1);
    expect(database.auditActions).toContain('export.requested');
    expect(database.outboxEvents).toEqual(['export.requested']);
  });

  it('generates the CSV file, stores it and completes the job with warnings', async () => {
    const created = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);
    const jobId = created.json().id as string;

    await app.get(ExportService).process(jobId);

    expect(storage.puts).toHaveLength(1);
    expect(storage.puts[0].storageKey).toContain('exports/jobcost_csv/');
    expect(storage.puts[0].contentType).toContain('text/csv');
    const job = database.jobs[0];
    expect(job.status).toBe('succeeded');
    expect(job.warnings).toContain('EXPORT_MATERIALS_UNAVAILABLE');
    expect(database.files).toHaveLength(1);
    expect(database.files[0].file_name).toBe('jobcost_2026-03-01_2026-03-31.csv');
    expect(database.outboxEvents).toContain('export.completed');

    const view = await app.inject({
      method: 'GET',
      url: `/api/v1/exports/${jobId}`,
      headers: { authorization: `Bearer ${await token(MANAGER_ID, 'manager')}` },
    });
    expect(view.statusCode).toBe(200);
    expect(view.json()).toMatchObject({
      id: jobId,
      type: 'jobcost_csv',
      status: 'succeeded',
      warnings: expect.arrayContaining(['EXPORT_MATERIALS_UNAVAILABLE']),
    });
  });

  it('reuses a succeeded job for the same snapshot instead of regenerating', async () => {
    const first = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);
    const jobId = first.json().id as string;
    await app.get(ExportService).process(jobId);

    const second = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);

    expect(second.statusCode).toBe(202);
    expect(second.json()).toMatchObject({ id: jobId, reused: true });
    expect(database.jobs).toHaveLength(1);
  });

  it('marks the job failed when storage is unavailable (C8 pending), emitting export.failed', async () => {
    storage.throwCode = 'EXPORT_STORAGE_UNAVAILABLE';
    const created = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);
    const jobId = created.json().id as string;

    await expect(app.get(ExportService).process(jobId)).rejects.toMatchObject({ code: 'EXPORT_STORAGE_UNAVAILABLE' });

    const job = database.jobs[0];
    expect(job.status).toBe('failed');
    expect(job.error_code).toBe('EXPORT_STORAGE_UNAVAILABLE');
    expect(database.outboxEvents).toContain('export.failed');
  });

  it('enforces the permission matrix for job creation', async () => {
    const csvByTechnician = await create('technician', {
      type: 'jobcost_csv',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, TECHNOLOGY_ID);
    expect(csvByTechnician.statusCode).toBe(403);

    const datevByManager = await create('manager', {
      type: 'datev_lodas',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);
    expect(datevByManager.statusCode).toBe(403);

    const otherTimesheet = await create('technician', {
      type: 'timesheet_pdf',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
      userId: OWNER_ID,
    }, TECHNOLOGY_ID);
    expect(otherTimesheet.statusCode).toBe(403);

    const ownTimesheet = await create('technician', {
      type: 'timesheet_pdf',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
      userId: TECHNOLOGY_ID,
    }, TECHNOLOGY_ID);
    expect(ownTimesheet.statusCode).toBe(202);
  });

  it('rejects DATEV requests failing preconditions (open entries, missing personnel number)', async () => {
    database.timeEntries[0].ended_at = null;
    database.timeEntries[0].duration_seconds = null;

    const openEntries = await create('owner', {
      type: 'datev_lodas',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, OWNER_ID);
    expect(openEntries.statusCode).toBe(422);
    expect(openEntries.json()).toMatchObject({ code: 'EXPORT_PRECONDITION_FAILED' });

    database.timeEntries[0].ended_at = new Date('2026-03-02T16:00:00.000Z');
    database.timeEntries[0].duration_seconds = 28_800;
    database.users[0].personnel_number = null;

    const missingPersonnel = await create('owner', {
      type: 'datev_lodas',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, OWNER_ID);
    expect(missingPersonnel.statusCode).toBe(422);
    expect(missingPersonnel.json()).toMatchObject({ code: 'EXPORT_MISSING_PERSONNEL_NUMBER' });

    // Owner escape hatch skips the open-entry check (and is recorded).
    database.users[0].personnel_number = '1234';
    const incomplete = await create('owner', {
      type: 'datev_lodas',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
      includeIncomplete: true,
    }, OWNER_ID);
    expect(incomplete.statusCode).toBe(202);
    const jobId = incomplete.json().id as string;
    // DATEV layouts await official specs (PRD Q1): the job fails explicitly.
    await expect(app.get(ExportService).process(jobId)).rejects.toBeTruthy();
    expect(database.jobs[0].status).toBe('failed');
    expect(['EXPORT_DATEV_SPECS_PENDING', 'EXPORT_GENERATION_FAILED']).toContain(database.jobs[0].error_code);
  });

  it('validates the request shape and periods', async () => {
    const badDates = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '31-12-2026',
      periodEnd: '2026-12-31',
    }, MANAGER_ID);
    // DTO validation rejects malformed dates before the service (400 layer).
    expect(badDates.statusCode).toBe(400);

    const inverted = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '2026-12-31',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);
    expect(inverted.statusCode).toBe(422);

    const missingUser = await create('manager', {
      type: 'timesheet_pdf',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);
    expect(missingUser.statusCode).toBe(422);
    expect(missingUser.json()).toMatchObject({ code: 'EXPORT_USER_REQUIRED' });
  });

  it('scopes listings and downloads: technician sees own jobs only', async () => {
    await create('manager', { type: 'jobcost_csv', periodStart: '2026-03-01', periodEnd: '2026-03-31' }, MANAGER_ID);
    const own = await create('technician', {
      type: 'timesheet_pdf',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
      userId: TECHNOLOGY_ID,
    }, TECHNOLOGY_ID);
    expect(own.statusCode).toBe(202);

    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/exports',
      headers: { authorization: `Bearer ${await token(TECHNOLOGY_ID, 'technician')}` },
    });
    expect(list.statusCode).toBe(200);
    const ids = list.json().map((job: { id: string }) => job.id);
    expect(ids).toContain(own.json().id);
    const jobs = database.jobs;
    expect(ids).toHaveLength(jobs.filter((job) => job.requested_by === TECHNOLOGY_ID).length);

    const csvJob = await app.inject({
      method: 'GET',
      url: `/api/v1/exports/${jobs[0].id}`,
      headers: { authorization: `Bearer ${await token(TECHNOLOGY_ID, 'technician')}` },
    });
    expect(csvJob.statusCode).toBe(404); // manager's CSV job — 404 for technicians

    const downloadDenied = await app.inject({
      method: 'GET',
      url: `/api/v1/exports/${jobs[0].id}/download-url`,
      headers: { authorization: `Bearer ${await token(TECHNOLOGY_ID, 'technician')}` },
    });
    expect(downloadDenied.statusCode).toBe(403);
  });

  it('issues an audited signed download URL for a succeeded job', async () => {
    const created = await create('manager', {
      type: 'jobcost_csv',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
    }, MANAGER_ID);
    const jobId = created.json().id as string;
    await app.get(ExportService).process(jobId);

    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/exports/${jobId}/download-url`,
      headers: { authorization: `Bearer ${await token(MANAGER_ID, 'manager')}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().expiresIn).toBe(300);
    expect(response.json().url).toContain('https://signed.test/');
    expect(database.auditActions).toContain('export.downloaded');
  });

  describe('timesheet workflow (Arch §8.5, §15 — AC-E2)', () => {
    it('creates a revision on PDF generation and supports confirm → finalize', async () => {
      const created = await create('technician', {
        type: 'timesheet_pdf',
        periodStart: '2026-03-01',
        periodEnd: '2026-03-31',
        userId: TECHNOLOGY_ID,
      }, TECHNOLOGY_ID);
      const jobId = created.json().id as string;
      await app.get(ExportService).process(jobId);

      expect(database.timesheets).toHaveLength(1);
      expect(database.timesheets[0]).toMatchObject({
        user_id: TECHNOLOGY_ID,
        status: 'generated',
        revision: 1,
      });

      const deniedFinalize = await app.inject({
        method: 'POST',
        url: `/api/v1/timesheets/${database.timesheets[0].id}/finalize`,
        headers: { authorization: `Bearer ${await token(TECHNOLOGY_ID, 'technician')}` },
      });
      expect(deniedFinalize.statusCode).toBe(403);

      const confirmed = await app.inject({
        method: 'POST',
        url: `/api/v1/timesheets/${database.timesheets[0].id}/confirm`,
        headers: { authorization: `Bearer ${await token(TECHNOLOGY_ID, 'technician')}` },
      });
      expect(confirmed.statusCode).toBe(200);
      expect(confirmed.json().status).toBe('employee_confirmed');

      const finalized = await app.inject({
        method: 'POST',
        url: `/api/v1/timesheets/${database.timesheets[0].id}/finalize`,
        headers: { authorization: `Bearer ${await token(MANAGER_ID, 'manager')}` },
      });
      expect(finalized.statusCode).toBe(200);
      expect(finalized.json().status).toBe('finalized');
      expect(database.auditActions).toContain('timesheet.confirmed');
      expect(database.auditActions).toContain('timesheet.finalized');
      expect(database.outboxEvents).toContain('timesheet.finalized');
    });

    it('regeneration supersedes the previous revision (new correction ⇒ new revision)', async () => {
      for (let i = 0; i < 2; i += 1) {
        const created = await create('technician', {
          type: 'timesheet_pdf',
          periodStart: '2026-03-01',
          periodEnd: '2026-03-31',
          userId: TECHNOLOGY_ID,
        }, TECHNOLOGY_ID);
        await app.get(ExportService).process(created.json().id as string);
      }

      expect(database.timesheets).toHaveLength(2);
      expect(database.timesheets[0].status).toBe('superseded');
      expect(database.timesheets[1]).toMatchObject({ status: 'generated', revision: 2 });
    });
  });
});
