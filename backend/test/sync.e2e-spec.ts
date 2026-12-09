import { ValidationPipe } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import type { Pool, PoolClient } from 'pg';

import { RequestContextInterceptor } from '../src/common/context/request-context.interceptor.js';
import { RequestContextStorage } from '../src/common/context/request-context.storage.js';
import { ClockService } from '../src/common/services/clock.service.js';
import { DATABASE_POOL } from '../src/database/database.constants.js';
import { TransactionService } from '../src/database/transaction.service.js';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { SyncController } from '../src/modules/sync/sync.controller.js';
import { SyncBatchEngine } from '../src/modules/sync/sync.engine.js';
import { SyncService } from '../src/modules/sync/sync.service.js';
import { SyncScrubService } from '../src/modules/sync/sync.scrub.service.js';
import { SYNC_HANDLER_REGISTRY, type SyncHandler } from '../src/modules/sync/sync.contracts.js';
import { TimeTransitionSyncHandler } from '../src/modules/sync/handlers/time.transition.handler.js';
import { UnavailableModuleSyncHandler } from '../src/modules/sync/sync.handler-registry.js';
import { TimeService } from '../src/modules/time/time.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { GeofenceService } from '../src/modules/geo/geofence.service.js';
import { PROJECTS_GEOFENCE_READER } from '../src/modules/geo/geo.contracts.js';
import { ActivityLogService } from '../src/modules/activity/activity-log.service.js';

const JWT_SECRET = 'sync-e2e-only-secret-with-more-than-32-characters';
const TECHNICIAN_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const MANAGER_ID = '0e5b7514-9fdd-4c90-ae65-5fe1e9d615ac';
const OTHER_ID = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const BAD_PROJECT_ID = '99999999-9999-4999-8999-999999999999';
const RADIUS_M = 150;

const uuid = (n: number): string =>
  `018f1c2e-9a01-7cc0-8a10-${String(n).padStart(12, '0')}`;

const DEVICE_ID = '9f0f4d52-7c6e-4b3d-8dd9-9c2f2c52d381';

type QueryResult = { rows: Record<string, any>[]; rowCount: number };

/**
 * Deterministic fake DB for the sync engine + Task 4 time service.
 * Enforces the sync_ledger unique `op_id` constraint so parallel duplicate
 * submissions race on it exactly like PostgreSQL would.
 */
class FakeSyncDatabase {
  private sequence = 0;
  nowMs = Date.parse('2026-03-02T16:00:00.000Z');

  users = new Set([TECHNICIAN_ID, MANAGER_ID, OTHER_ID]);
  shifts: Array<Record<string, any>> = [];
  entries: Array<Record<string, any>> = [];
  verifications: Array<Record<string, any>> = [];
  ledger: Array<Record<string, any>> = [];
  conflicts: Array<Record<string, any>> = [];
  outboxEvents: Array<Record<string, any>> = [];
  auditActions: string[] = [];
  /** Projects the fake ProjectsService knows; others → PROJECT_NOT_FOUND. */
  knownProjects = new Set([PROJECT_ID]);

  reset(): void {
    this.sequence = 0;
    this.nowMs = Date.parse('2026-03-02T16:00:00.000Z');
    this.shifts = [];
    this.entries = [];
    this.verifications = [];
    this.ledger = [];
    this.conflicts = [];
    this.outboxEvents = [];
    this.auditActions = [];
  }

  tick(ms: number): void {
    this.nowMs += ms;
  }

  async connect(): Promise<PoolClient> {
    return this as unknown as PoolClient;
  }

  release(): void {}

  private pendingLedger: Record<string, any> | null = null;

  async query(text: string, values: unknown[] = []): Promise<QueryResult> {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase();

    if (sql === "select timezone from company_settings where organization_id = nullif(current_setting('app.organization_id', true), '')::uuid") {
      return this.result([{ timezone: 'Europe/Berlin' }]);
    }
    if (sql.includes('from leave_day_allocations a')) return this.result();
    const [first, second, third] = values;

    if (/^(begin|commit|rollback)$/.test(sql) || sql.startsWith('select set_config') || sql === 'set local role app_tenant') return this.result();

    // Engine-managed savepoints: snapshot the mutable tables so ROLLBACK TO
    // restores them (mirrors the real per-op transaction semantics).
    if (sql.startsWith('savepoint')) {
      (this as unknown as { savepoints: Map<string, string> }).savepoints ??= new Map();
      (this as unknown as { savepoints: Map<string, string> }).savepoints.set(
        sql.split(' ')[1],
        JSON.stringify({
          ledger: this.ledger,
          conflicts: this.conflicts,
          entries: this.entries,
          shifts: this.shifts,
          verifications: this.verifications,
          outboxEvents: this.outboxEvents,
          auditActions: this.auditActions,
          sequence: this.sequence,
        }),
      );
      return this.result();
    }

    if (sql.startsWith('rollback to savepoint')) {
      const store = (this as unknown as { savepoints?: Map<string, string> }).savepoints;
      const snapshot = store?.get(sql.replace('rollback to savepoint ', '').trim());
      if (snapshot) {
        const state = JSON.parse(snapshot) as Record<string, unknown>;
        this.ledger = state.ledger as typeof this.ledger;
        this.conflicts = state.conflicts as typeof this.conflicts;
        this.entries = state.entries as typeof this.entries;
        this.shifts = state.shifts as typeof this.shifts;
        this.verifications = state.verifications as typeof this.verifications;
        this.outboxEvents = state.outboxEvents as typeof this.outboxEvents;
        this.auditActions = state.auditActions as typeof this.auditActions;
        this.sequence = state.sequence as number;
        // Date fields come back as ISO strings after the round-trip.
        for (const entry of this.entries) if (entry.started_at) entry.started_at = new Date(entry.started_at);
        for (const entry of this.entries) if (entry.ended_at) entry.ended_at = new Date(entry.ended_at);
        for (const shift of this.shifts) {
          shift.started_at = shift.started_at ? new Date(shift.started_at) : null;
          shift.ended_at = shift.ended_at ? new Date(shift.ended_at) : null;
        }
      }
      return this.result();
    }

    if (sql.startsWith('release savepoint')) {
      const store = (this as unknown as { savepoints?: Map<string, string> }).savepoints;
      store?.delete(sql.replace('release savepoint ', '').trim());
      return this.result();
    }

    /* ── sync engine ledger & conflicts ─────────────────────────────── */

    if (sql.startsWith('select id, user_id, status, error_code, result from sync_ledger')) {
      const row = this.ledger.find((l) => l.op_id === String(first));
      return this.result(row ? [{ ...row, id: row.id ?? row.op_id }] : []);
    }

    if (sql.startsWith('select id from sync_ledger where op_id')) {
      const row = this.ledger.find((l) => l.op_id === String(first));
      return this.result(row ? [{ id: row.id }] : []);
    }

    if (sql.startsWith('insert into sync_ledger')) {
      const opId = String(values[2]);
      const existing = this.ledger.find((l) => l.op_id === opId);
      if (existing) {
        // DDS §6: UNIQUE (op_id) backstop — race losers see 23505.
        const err = new Error('duplicate key value violates unique constraint');
        (err as { code?: string }).code = '23505';
        (err as { constraint?: string }).constraint = 'sync_ledger_op_id_key';
        throw err;
      }
      const row = {
        id: `ledger-${(++this.sequence).toString().padStart(8, '0')}`,
        user_id: String(first),
        op_id: opId,
        status: sql.includes("'rejected'") ? 'rejected' : 'applied',
        op_type: String(values[5]),
        result: sql.includes("'rejected'") ? {} : {},
        error_code: null as string | null,
      };
      if (row.status === 'rejected') row.error_code = String(values[13]);
      this.ledger.push(row);
      return this.result(row.status === 'rejected' ? [{ id: row.id }] : [{ id: row.id }]);
    }

    if (sql.startsWith('update sync_ledger set result')) {
      const row = this.ledger.find((l) => l.id === String(first));
      if (row) {
        row.result = JSON.parse(String(values[1] ?? 'null'));
      }
      return this.result();
    }

    if (sql.startsWith('insert into sync_conflicts')) {
      const row = {
        id: `conflict-${(++this.sequence).toString().padStart(8, '0')}`,
        sync_ledger_id: String(first),
        user_id: String(second),
        entity_type: String(values[2] ?? values[1] ?? 'time'),
        conflict_type: String(values[3] ?? values[2] ?? ''),
        status: 'open',
      };
      this.conflicts.push(row);
      return this.result([{ id: row.id }]);
    }

    /* ── Task 4 time service ────────────────────────────────────────── */

    if (sql.includes('from users') && sql.includes('for update')) {
      return this.result(this.users.has(String(first)) ? [{ id: first }] : []);
    }

    if (sql.includes('from work_shifts') && sql.includes('ended_at is null') && sql.includes('for update')) {
      const shift = this.shifts.find(
        (s) => s.user_id === String(first) && s.ended_at === null,
      );
      return this.result(
        shift
          ? [{ id: shift.id, current_state: shift.current_state, started_at: shift.started_at, ended_at: null }]
          : [],
      );
    }

    if (sql.includes('from work_shifts') && sql.includes('ended_at is not null')) {
      const previous = this.shifts
        .filter((s) => s.user_id === String(first) && s.ended_at !== null)
        .at(-1);
      return this.result(previous ? [{ id: previous.id }] : []);
    }

    if (sql.startsWith('select id, type, project_id, started_at, is_verified_onsite from time_entries')) {
      const entry = this.entries.find(
        (e) =>
          e.shift_id === String(first) &&
          e.user_id === String(second) &&
          e.status === 'active' &&
          e.ended_at === null,
      );
      return this.result(
        entry
          ? [
              {
                id: entry.id,
                type: entry.type,
                project_id: entry.project_id,
                started_at: entry.started_at,
                is_verified_onsite: entry.is_verified_onsite,
              },
            ]
          : [],
      );
    }

    if (sql.includes('type = \'work\'') && sql.includes('from time_entries')) {
      const entry = this.entries
        .filter(
          (e) =>
            e.shift_id === String(first) &&
            e.user_id === String(second) &&
            e.type === 'work' &&
            e.status === 'active',
        )
        .at(-1);
      return this.result(entry ? [{ project_id: entry.project_id }] : []);
    }

    if (sql.includes('from company_settings o') && sql.includes('insert into work_shifts')) {
      const shift = {
        id: `shift-${(++this.sequence).toString().padStart(8, '0')}`,
        user_id: String(first),
        current_state: 'working',
        started_at: new Date(this.nowMs),
        ended_at: null,
        version: 1,
      };
      this.shifts.push(shift);
      return this.result([
        {
          id: shift.id,
          current_state: 'working',
          started_at: shift.started_at,
          ended_at: null,
        },
      ]);
    }

    if (sql.startsWith('update time_entries set ended_at')) {
      const entry = this.entries.find((e) => e.id === String(first));
      if (entry) {
        entry.ended_at = new Date(this.nowMs);
        entry.duration_seconds = Math.floor(
          (entry.ended_at.getTime() - entry.started_at.getTime()) / 1000,
        );
      }
      return this.result();
    }

    if (sql.startsWith('insert into time_entries')) {
      // Columns: shift, user, type, project, started_at, verified, created_by,
      // source, claimed_started_at, sync_event_id — created_by reuses the user
      // parameter ($2), so the JS values array is 9 long.
      const entry = {
        id: `entry-${(++this.sequence).toString().padStart(8, '0')}`,
        shift_id: String(first),
        user_id: String(second),
        type: String(third),
        project_id: (values[3] as string | null) ?? null,
        started_at: new Date(values[4] as string),
        ended_at: null,
        duration_seconds: null,
        status: 'active',
        is_verified_onsite: Boolean(values[5]),
        source: values[6] === undefined ? 'online' : String(values[6]),
        claimed_started_at: (values[7] as string | null) ?? null,
        sync_event_id: (values[8] as string | null) ?? null,
      };
      this.entries.push(entry);
      return this.result([
        {
          id: entry.id,
          type: entry.type,
          project_id: entry.project_id,
          started_at: entry.started_at,
          is_verified_onsite: entry.is_verified_onsite,
        },
      ]);
    }

    if (sql.startsWith("update work_shifts set current_state = 'stopped'")) {
      const shift = this.shifts.find(
        (s) => s.id === String(first) && s.user_id === String(second) && s.ended_at === null,
      );
      if (shift) {
        shift.current_state = 'stopped';
        shift.ended_at = new Date(values[2] as string);
        shift.version += 1;
      }
      return this.result();
    }

    if (sql.startsWith('update work_shifts set current_state = $2')) {
      const shift = this.shifts.find(
        (s) => s.id === String(first) && s.user_id === String(values[3]) && s.ended_at === null,
      );
      if (shift) {
        shift.current_state = String(values[1]);
        shift.state_changed_at = new Date(values[2] as string);
        shift.version += 1;
      }
      return this.result();
    }

    /* ── geofence (Task 6 read algorithms) ──────────────────────────── */

    if (sql.includes("select settings from company_settings where organization_id = nullif(current_setting('app.organization_id', true), '')::uuid")) {
      return this.result([{ settings: {} }]);
    }

    if (sql.startsWith('select st_distance(')) {
      return this.result([{ distance_m: 100 }]);
    }

    if (sql.startsWith('insert into geofence_verifications')) {
      this.verifications.push({
        time_entry_id: String(first),
        user_id: String(second),
        action: String(values[3]),
        has_location: Boolean(values[4]),
        outcome: String(values[11]),
      });
      return this.result();
    }

    /* ── audit & outbox ─────────────────────────────────────────────── */

    if (sql.startsWith('insert into outbox_events')) {
      this.outboxEvents.push({
        event_type: String(values[0]),
        aggregate_type: String(values[1]),
        payload: JSON.parse(String(values[3] ?? '{}')),
        source: values[4] === undefined ? 'api' : String(values[4]),
        causation_id: values[5] === undefined ? null : values[5],
      });
      return this.result();
    }

    if (sql.startsWith('insert into audit_log')) {
      this.auditActions.push(String(values[2]));
      return this.result();
    }

    if (sql.startsWith('select to_regclass')) {
      return this.result([{ has_leave_requests: false }]);
    }

    throw new Error(`Unhandled fake sync database query: ${sql}`);
  }

  private result(rows: Record<string, any>[] = []): QueryResult {
    return { rows, rowCount: rows.length };
  }
}

describe('Offline batch sync E2E (Task 7)', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;
  const database = new FakeSyncDatabase();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({}),
      ],
      controllers: [SyncController],
      providers: [
        TimeTransitionSyncHandler,
        TimeService,
        GeofenceService,
        TransactionService,
        SyncBatchEngine,
        SyncService,
        SyncScrubService,
        { provide: ActivityLogService, useValue: { info: () => undefined, error: () => undefined } },
        {
          provide: ClockService,
          useValue: {
            now: () => new Date(database.nowMs),
            getTime: () => database.nowMs,
          },
        },
        {
          provide: ProjectsService,
          useValue: {
            getGeofence: async (projectId: string) => {
              if (!database.knownProjects.has(projectId)) {
                const error = new Error('PROJECT_NOT_FOUND');
                (error as { code?: string }).code = 'PROJECT_NOT_FOUND';
                throw error;
              }
              return {
                projectId,
                coordinates: { latitude: 48.1, longitude: 11.5 },
                radiusM: RADIUS_M,
                status: 'active',
              };
            },
          },
        },
        {
          provide: DATABASE_POOL,
          useValue: database as unknown as Pool,
        },
        {
          provide: PROJECTS_GEOFENCE_READER,
          useValue: {
            getGeofence: async (projectId: string) =>
              database.knownProjects.has(projectId)
                ? { projectId, latitude: 48.1, longitude: 11.5, radiusM: RADIUS_M }
                : undefined,
          },
        },          {
          provide: SYNC_HANDLER_REGISTRY,
          useFactory: (timeHandler: TimeTransitionSyncHandler) => {
            // Engine production registry: only time.transition is live in
            // this codebase; the others stay handler slots (§7).
            const handlers = new Map<string, SyncHandler>();
            handlers.set('time.transition', timeHandler);
            handlers.set(
              'chat.message_send',
              new UnavailableModuleSyncHandler(
                'chat.message_send',
                'ChatModule (Task 10, Dev3)',
              ),
            );
            return handlers;
          },
          inject: [TimeTransitionSyncHandler],
        },
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        RequestContextStorage,
        {
          provide: APP_INTERCEPTOR,
          useClass: RequestContextInterceptor,
        },
        {
          provide: ConfigService,
          useValue: { get: () => JWT_SECRET },
        },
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

  beforeEach(() => database.reset());
  afterAll(async () => app?.close());

  async function send(payload: unknown, userId = TECHNICIAN_ID) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/sync/batch',
      headers: {
        authorization: `Bearer ${jwt.sign(
          { sub: userId, sid: 'sync-e2e', role: userId === MANAGER_ID ? 'manager' : 'technician', org: '11111111-1111-4111-8111-111111111111' },
          { secret: JWT_SECRET, expiresIn: '5m', algorithm: 'HS256' },
        )}`,
      },
      payload: payload as Record<string, unknown>,
    });
  }

  const timeOp = (
    n: number,
    deviceSeq: number,
    payload: Record<string, unknown>,
    extra: Partial<Record<string, unknown>> = {},
  ) => ({
    op_id: uuid(n),
    device_seq: deviceSeq,
    op_type: 'time.transition',
    entity_key: 'shift:local-day',
    client_ts: new Date(database.nowMs - 60_000).toISOString(),
    payload,
    ...extra,
  });

  describe('AC-S1 — replay is idempotent', () => {
    it('replaying a batch 5× gives identical state; applied once, then duplicate', async () => {
      const clockIn = timeOp(11, 1, {
        to_state: 'working',
        project_id: PROJECT_ID,
        location: { lat: 48.1, lng: 11.5, accuracy_m: 18, captured_at: new Date(database.nowMs - 90_000).toISOString() },
      });

      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(30),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [clockIn],
      };

      const first = await send(batch);
      expect(first.statusCode).toBe(200);
      const firstBody = first.json();
      expect(firstBody.results[0].status).toBe('applied');
      expect(firstBody.results[0].result.verified).toBe(true);
      expect(firstBody.results[0].result.verificationOutcome).toBe('inside');

      const entriesAfterFirst = database.entries.length;

      for (let i = 0; i < 4; i += 1) {
        database.tick(100);
        const replay = await send(batch);
        const result = replay.json().results[0];
        expect(result.status).toBe('duplicate');
        expect(result.original_status).toBe('applied');
        expect(result.result).toEqual(firstBody.results[0].result);
      }

      // Business state unchanged by replays.
      expect(database.entries).toHaveLength(entriesAfterFirst);
      expect(database.shifts).toHaveLength(1);
      expect(database.verifications).toHaveLength(1);
    });
  });

  describe('AC-S2 — invalid op isolated; dependents skipped', () => {
    it('rejected op reports the error; same-entity and later time ops are skipped_dependency', async () => {
      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(31),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [
          // 1) valid clock-in
          timeOp(12, 1, {
            to_state: 'working',
            project_id: PROJECT_ID,
          }),
          // 2) invalid: driving without destination project
          timeOp(13, 2, { to_state: 'driving' }),
          // 3) dependent on the same entity → skipped
          timeOp(14, 3, { to_state: 'break' }),
          // 4) independent, non-time op → handler slot error (unavailable)
          {
            op_id: uuid(15),
            device_seq: 4,
            op_type: 'chat.message_send',
            client_ts: new Date(database.nowMs - 60_000).toISOString(),
            payload: { room_id: 'x', client_message_id: 'y', body: 'hi' },
          },
          // 5) later time op of the same user → skipped
          timeOp(16, 5, { to_state: 'working', project_id: PROJECT_ID }),
        ],
      };

      const response = await send(batch);
      expect(response.statusCode).toBe(200);
      const results = response.json().results;

      expect(results[0].status).toBe('applied');
      expect(results[1].status).toBe('rejected');
      expect(results[1].code).toBe('TIME_PROJECT_REQUIRED');
      expect(results[2].status).toBe('skipped_dependency');
      expect(results[2].depends_on).toBe(uuid(13));
      expect(results[3].status).toBe('error');
      expect(results[3].retryable).toBe(true);
      expect(results[3].code).toBe('SYNC_HANDLER_NOT_AVAILABLE');
      expect(results[4].status).toBe('skipped_dependency');
      expect(results[4].depends_on).toBe(uuid(13));

      // Skipped/erred ops are unrecorded; only applied + rejected are ledgered.
      const ledgerOps = database.ledger.map((row) => row.op_id);
      expect(ledgerOps).toContain(uuid(12));
      expect(ledgerOps).toContain(uuid(13));
      expect(ledgerOps).not.toContain(uuid(14));
      expect(ledgerOps).not.toContain(uuid(15));
      expect(ledgerOps).not.toContain(uuid(16));
    });
  });

  describe('AC-S3 — kill-process-mid-batch / lost response', () => {
    it('a resend of the same batch yields duplicates without duplicate effects', async () => {
      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(32),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [
          timeOp(17, 1, {
            to_state: 'working',
            project_id: PROJECT_ID,
            location: { lat: 48.1, lng: 11.5, accuracy_m: 18, captured_at: new Date(database.nowMs - 90_000).toISOString() },
          }),
          timeOp(18, 2, { to_state: 'break' }),
          timeOp(19, 3, { to_state: 'stopped' }),
        ],
      };

      const first = await send(batch);
      expect(first.json().results.map((r: any) => r.status)).toEqual([
        'applied',
        'applied',
        'applied',
      ]);

      // "Connection killed mid-response": resend the identical batch.
      database.tick(500);
      const resend = await send(batch);
      expect(resend.json().results.map((r: any) => r.status)).toEqual([
        'duplicate',
        'duplicate',
        'duplicate',
      ]);

      // No duplicate time entries, verifications or events (§7 exactly-once).
      expect(database.entries).toHaveLength(2); // work + break; stopped closes
      expect(database.verifications).toHaveLength(1);
    });
  });

  describe('AC-S4 — client clock skew never future-dates', () => {
    it('a 2 h fast clock is corrected; the entry lands at effective server time', async () => {
      const fastNow = database.nowMs + 7_200_000;
      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(33),
        sent_at: new Date(fastNow - 1_000).toISOString(),
        operations: [
          {
            ...timeOp(20, 1, {
              to_state: 'working',
              project_id: PROJECT_ID,
            }),
            client_ts: new Date(fastNow - 60_000).toISOString(),
          },
        ],
      };

      const response = await send(batch);
      const result = response.json().results[0];
      expect(response.json().clock_offset_ms).toBeLessThanOrEqual(-7100_000);
      expect(result.status).toBe('applied');

      const entry = database.entries[0];
      expect(entry.started_at.getTime()).toBeLessThanOrEqual(database.nowMs);
      expect(new Date(entry.claimed_started_at).getTime()).toBeGreaterThan(
        database.nowMs,
      );
      // No sync-event op was published as a client op (see next suite for flags).
    });

    it('timestamps beyond the max_offline_age window are rejected SYNC_TIMESTAMP_INVALID', async () => {
      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(34),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [
          {
            ...timeOp(21, 1, { to_state: 'working', project_id: PROJECT_ID }),
            client_ts: new Date(database.nowMs - 20 * 24 * 60 * 60 * 1_000).toISOString(),
          },
        ],
      };

      const response = await send(batch);
      const result = response.json().results[0];
      expect(result.status).toBe('rejected');
      expect(result.code).toBe('SYNC_TIMESTAMP_INVALID');
      expect(database.ledger[0].error_code).toBe('SYNC_TIMESTAMP_INVALID');
    });
  });

  describe('AC-S5 — sync emits normal domain events with sync provenance', () => {
    it('time events carry source=sync and causation_id=op_id; no client-op event exists', async () => {
      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(35),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [
          timeOp(22, 1, {
            to_state: 'working',
            project_id: PROJECT_ID,
            location: { lat: 48.1, lng: 11.5, accuracy_m: 18, captured_at: new Date(database.nowMs - 90_000).toISOString() },
          }),
        ],
      };

      await send(batch);

      const events = database.outboxEvents;
      expect(events.map((e) => e.event_type)).toContain('time.shift.started');
      expect(events.map((e) => e.event_type)).toContain('geofence.verified');

      for (const event of events) {
        expect(event.source).toBe('sync');
        expect(event.causation_id).toBe(uuid(22));
      }
      expect(events.every((e) => typeof e.event_type === 'string')).toBe(true);
      // The sync-ledger op ids never appear as event types.
      expect(events.filter((e) => e.event_type === 'sync.operation')).toHaveLength(0);
    });
  });

  describe('envelope validation', () => {
    it('rejects an unsupported protocol version (409)', async () => {
      const response = await send({
        protocol_version: 2,
        device_id: DEVICE_ID,
        batch_id: uuid(36),
        sent_at: new Date(database.nowMs).toISOString(),
        operations: [],
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().code).toBe('SYNC_PROTOCOL_UNSUPPORTED');
    });

    it('rejects batches above the op limit (413)', async () => {
      const operations = Array.from({ length: 101 }, (_, i) =>
        timeOp(100 + i, i + 1, { to_state: 'working', project_id: PROJECT_ID }),
      );
      const response = await send({
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(37),
        sent_at: new Date(database.nowMs).toISOString(),
        operations,
      });

      expect(response.statusCode).toBe(413);
      expect(response.json().code).toBe('SYNC_BATCH_TOO_LARGE');
    });

    it('rejects unknown op types per operation (permanent)', async () => {
      const response = await send({
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(38),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [
          {
            op_id: uuid(150),
            device_seq: 1,
            op_type: 'presences.pulse',
            client_ts: new Date(database.nowMs - 60_000).toISOString(),
            payload: {},
          },
        ],
      });

      const result = response.json().results[0];
      expect(result.status).toBe('rejected');
      expect(result.code).toBe('SYNC_OP_TYPE_UNSUPPORTED');
    });

    it('rejects duplicate device_seq inside one batch (SYNC_SEQ_INVALID)', async () => {
      const response = await send({
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(39),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [
          timeOp(151, 7, { to_state: 'working', project_id: PROJECT_ID }),
          timeOp(152, 7, { to_state: 'break' }),
        ],
      });

      const results = response.json().results;
      expect(results[0].status).toBe('applied');
      expect(results[1].status).toBe('rejected');
      expect(results[1].code).toBe('SYNC_SEQ_INVALID');
    });

    it('rejects op replay under a different op owner (SYNC_OP_OWNER_MISMATCH)', async () => {
      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(40),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [
          timeOp(23, 1, { to_state: 'working', project_id: PROJECT_ID }),
        ],
      };

      await send(batch);

      // Same op_id replayed by another user.
      const stolen = {
        ...batch,
        batch_id: uuid(41),
        operations: [timeOp(23, 1, { to_state: 'working', project_id: PROJECT_ID })],
      };
      const response = await send(stolen, OTHER_ID);
      expect(response.json().results[0].status).toBe('rejected');
      expect(response.json().results[0].code).toBe('SYNC_OP_OWNER_MISMATCH');
    });
  });

  describe('parallel duplicate submissions', () => {
    it('racing identical ops produce exactly one business effect and one duplicate', async () => {
      // Reset the pre-tx probe so both requests miss and hit the unique index.
      const op = timeOp(24, 1, {
        to_state: 'working',
        project_id: PROJECT_ID,
        location: { lat: 48.1, lng: 11.5, accuracy_m: 18, captured_at: new Date(database.nowMs - 90_000).toISOString() },
      });
      const batch = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(42),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [op],
      };

      const [a, b] = await Promise.all([send(batch), send(batch)]);
      const statuses = [a.json().results?.[0]?.status, b.json().results?.[0]?.status];
      expect(statuses.filter((status) => status === 'applied')).toHaveLength(1);
      expect(statuses.filter((status) => status === 'duplicate')).toHaveLength(1);

      expect(database.entries).toHaveLength(1);
      expect(database.shifts).toHaveLength(1);
      expect(database.verifications).toHaveLength(1);
    });
  });

  describe('performance — 100-event batch under 5 seconds (NFR-2)', () => {
    it('processes a 100-op batch in under 5 s', async () => {
      const operations = [
        timeOp(70, 1, {
          to_state: 'working',
          project_id: PROJECT_ID,
          location: { lat: 48.1, lng: 11.5, accuracy_m: 18, captured_at: new Date(database.nowMs - 90_000).toISOString() },
        }),
        ...Array.from({ length: 99 }, (_, i) =>
          // Alternating break/working on the same shift — the engine sorts by
          // device_seq and applies each transition sequentially.
          timeOp(71 + i, i + 2, {
            to_state: i % 2 === 0 ? 'break' : 'working',
            project_id: i % 2 === 0 ? undefined : PROJECT_ID,
          }),
        ),
      ];

      database.tick(1);
      const startedAt = process.hrtime.bigint();
      const response = await send({
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(52),
        sent_at: new Date(database.nowMs - 10).toISOString(),
        operations,
      });
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;

      expect(response.statusCode).toBe(200);
      const results = response.json().results;
      expect(results).toHaveLength(100);
      expect(results.every((r: any) => r.status === 'applied')).toBe(true);
      expect(elapsedMs).toBeLessThan(5_000);
      expect(database.entries.filter((e) => e.ended_at !== null).length).toBeGreaterThanOrEqual(
        99,
      );
    });
  });

  describe('full simulated technician-day offline replay with shuffled retries', () => {
    it('applies a shuffled, partially retried day exactly once', async () => {
      const day = [
        timeOp(60, 1, {
          to_state: 'working',
          project_id: PROJECT_ID,
          location: { lat: 48.1, lng: 11.5, accuracy_m: 18, captured_at: new Date(database.nowMs - 90_000).toISOString() },
        }),
        timeOp(61, 2, { to_state: 'break' }),
        timeOp(62, 3, { to_state: 'working', project_id: PROJECT_ID }),
        timeOp(63, 4, { to_state: 'driving', project_id: PROJECT_ID }),
        timeOp(64, 5, { to_state: 'working', project_id: PROJECT_ID }),
        timeOp(65, 6, { to_state: 'stopped' }),
      ];

      // Batch 1: shuffled order (client resends out of order; engine sorts by
      // device_seq) and only part of the day — the technician lost coverage.
      const partial = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(50),
        sent_at: new Date(database.nowMs - 500).toISOString(),
        operations: [day[4], day[1], day[0]],
      };

      const first = await send(partial);
      const firstResults = first.json().results;
      // Engine processes in seq order: clock_in, break, working are all valid
      // transitions of a single shift and apply in device_seq order.
      expect(firstResults.map((r: any) => r.status)).toEqual([
        'applied',
        'applied',
        'applied',
      ]);

      // Batch 2: duplicate resend of the same partial (lost response).
      database.tick(300);
      await send(partial);
      expect(database.shifts).toHaveLength(1);

      // Batch 3: remaining day, arriving with a duplicate of an already
      // applied op and the tail of the day.
      const tail = {
        protocol_version: 1,
        device_id: DEVICE_ID,
        batch_id: uuid(51),
        sent_at: new Date(database.nowMs - 200).toISOString(),
        operations: [day[0], day[3], day[5]],
      };
      const third = await send(tail);
      const thirdResults = third.json().results;
      expect(thirdResults[0].status).toBe('duplicate'); // replayed clock-in
      expect(thirdResults[1].status).toBe('applied'); // driving
      expect(thirdResults[2].status).toBe('applied'); // clock-out

      // Final state of the simulated day: the five-device_seq day minus the
      // never-submitted seq 3 op.
      expect(database.shifts).toHaveLength(1);
      expect(database.shifts[0].current_state).toBe('stopped');
      expect(database.shifts[0].ended_at).not.toBeNull();
      expect(database.entries.map((e) => e.type)).toEqual([
        'work',
        'break',
        'work',
        'travel',
      ]);
      for (const entry of database.entries) {
        expect(entry.source).toBe('sync');
      }

      // Ledger holds each submitted op exactly once, applied — six day ops
      // minus the missing seq 3 op, the rest deduplicated across batches.
      const timeLedgerOps = database.ledger.filter(
        (row) => row.op_type === 'time.transition',
      );
      expect(timeLedgerOps).toHaveLength(5);
      expect(new Set(timeLedgerOps.map((row) => row.op_id)).size).toBe(5);
    });
  });
});
