import { NotFoundException, ValidationPipe } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../src/database/database.constants.js';
import { TransactionService } from '../src/database/transaction.service.js';
import { ClockService } from '../src/common/services/clock.service.js';
import { RequestContextInterceptor } from '../src/common/context/request-context.interceptor.js';
import { RequestContextStorage } from '../src/common/context/request-context.storage.js';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { PROJECTS_GEOFENCE_READER, type GeofenceEvaluation } from '../src/modules/geo/geo.contracts.js';
import { GeofenceService } from '../src/modules/geo/geofence.service.js';
import { DEFAULT_GEOFENCE_THRESHOLDS } from '../src/modules/geo/geofence.service.js';
import { TimeController } from '../src/modules/time/time.controller.js';
import { TimeService } from '../src/modules/time/time.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';

const JWT_SECRET = 'time-tracking-e2e-only-secret-with-more-than-32-characters';
const TECHNICIAN_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const IDLE_TECHNICIAN_ID = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
const BREAK_TECHNICIAN_ID = 'b5f07e2b-33b0-4b5f-95b6-055b4456341f';
const STOPPED_TECHNICIAN_ID = '523a9a85-24ca-48a4-ae9c-bbe8a617e03e';
const MANAGER_ID = '8ed9206c-2217-4871-ad9a-1b839b1057ab';
const OWNER_ID = '0b2a54f3-ae6a-4dd9-aee3-c23f6755d92f';
const PROJECT_ID = '0e5b7514-9fdd-4c90-ae65-5fe1e9d615ac';

type FakeShift = {
  id: string;
  user_id: string;
  current_state: string;
  started_at: Date;
  state_changed_at: Date;
  ended_at: Date | null;
  work_date: string;
  needs_review: boolean;
  version: number;
};

type FakeEntry = {
  id: string;
  shift_id: string;
  user_id: string;
  type: string;
  project_id: string | null;
  started_at: Date;
  ended_at: Date | null;
  duration_seconds: number | null;
  status: string;
  is_verified_onsite: boolean;
  supersedes_id?: string | null;
};

type QueryResult = { rows: Record<string, any>[]; rowCount: number };

class InMemoryTimeDatabase {
  approvedLeave = false;
  shifts: FakeShift[] = [];
  entries: FakeEntry[] = [];
  corrections: Record<string, unknown>[] = [];
  audits: unknown[][] = [];
  outbox: unknown[][] = [];
  private sequence = 0;
  private clock = Date.parse('2026-10-15T08:00:00.000Z');
  private readonly users = new Set([
    TECHNICIAN_ID, IDLE_TECHNICIAN_ID, BREAK_TECHNICIAN_ID, STOPPED_TECHNICIAN_ID, MANAGER_ID, OWNER_ID,
  ]);
  private readonly projects = new Set([PROJECT_ID]);

  reset(): void {
    this.approvedLeave = false;
    this.shifts = [];
    this.entries = [];
    this.corrections = [];
    this.audits = [];
    this.outbox = [];
    this.sequence = 0;
    this.clock = Date.parse('2026-10-15T08:00:00.000Z');
  }

  async connect(): Promise<PoolClient> {
    return this as unknown as PoolClient;
  }

  release(): void {}

  async query(text: string, values: unknown[] = []): Promise<QueryResult> {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase();

    if (sql === "select timezone from company_settings where organization_id = nullif(current_setting('app.organization_id', true), '')::uuid") {
      return this.result([{ timezone: 'Europe/Berlin' }]);
    }
    if (sql.includes('from leave_day_allocations a')) {
      return this.result(this.approvedLeave ? [{ id: 'leave-1', end_date: '2026-10-15', part: 'full' }] : []);
    }
    const [first, second, third, fourth, fifth] = values;

    if (/^(begin|commit|rollback)$/.test(sql) || sql.startsWith('select set_config') || sql === 'set local role app_tenant') return this.result();

    if (sql.includes('from users') && sql.includes('for update')) {
      return this.result(this.users.has(String(first)) ? [{ id: first }] : []);
    }

    if (sql.includes('from work_shifts where user_id = $1 and ended_at is null')) {
      const shift = this.shifts.find((row) => row.user_id === first && row.ended_at === null);
      return this.result(shift ? [this.shiftRow(shift)] : []);
    }

    if (sql.includes('from work_shifts') && sql.includes('ended_at is not null')) {
      const shift = this.shifts
        .filter((row) => row.user_id === first && row.ended_at !== null)
        .sort((a, b) => b.ended_at!.getTime() - a.ended_at!.getTime())[0];
      return this.result(shift ? [{ id: shift.id }] : []);
    }

    if (sql.includes('from time_entries') && sql.includes("type = 'work'")) {
      const entry = this.entries
        .filter((row) => row.shift_id === first && row.user_id === second && row.type === 'work')
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      return this.result(entry ? [{ project_id: entry.project_id }] : []);
    }

    if (sql.startsWith('select id, shift_id, user_id, type, project_id, started_at')) {
      const entry = this.entries.find((row) => row.id === first);
      return this.result(entry ? [{
        ...entry,
        duration_seconds: entry.duration_seconds,
        is_verified_onsite: entry.is_verified_onsite,
      }] : []);
    }

    if (sql.startsWith('select user_id, ended_at from work_shifts')) {
      const shift = this.shifts.find((row) => row.id === first);
      return this.result(shift ? [{ user_id: shift.user_id, ended_at: shift.ended_at }] : []);
    }

    if (sql.startsWith('select id, user_id, ended_at from work_shifts')) {
      const shift = this.shifts.find((row) => row.id === first);
      return this.result(shift ? [{ id: shift.id, user_id: shift.user_id, ended_at: shift.ended_at }] : []);
    }

    if (sql.includes('from time_entries') && sql.includes('for update')) {
      const entry = this.entries.find(
        (row) => row.shift_id === first && row.user_id === second && row.status === 'active' && row.ended_at === null,
      );
      return this.result(entry ? [this.entryRow(entry)] : []);
    }

    if (sql.startsWith('select id from projects')) {
      return this.result(this.projects.has(String(first)) ? [{ id: first }] : []);
    }

    if (sql.startsWith('update time_entries set status = \'superseded\'')) {
      const entry = this.entries.find((row) => row.id === first);
      if (entry) entry.status = 'superseded';
      return this.result();
    }

    if (sql.startsWith('insert into time_entries') && sql.includes('supersedes_id')) {
      const startedAt = new Date(String(fifth));
      const endedValue = values[5];
      const endedAt = endedValue === null || endedValue === undefined
        ? null
        : new Date(String(endedValue));
      const entry: FakeEntry = {
        id: this.id(),
        shift_id: String(first),
        user_id: String(second),
        type: String(third),
        project_id: (fourth as string | null) ?? null,
        started_at: startedAt,
        ended_at: endedAt,
        duration_seconds: endedAt ? Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000) : null,
        status: 'active',
        is_verified_onsite: false,
        supersedes_id: String(values[6]),
      };
      this.entries.push(entry);
      return this.result([{
        id: entry.id,
        started_at: entry.started_at,
        ended_at: entry.ended_at,
        duration_seconds: entry.duration_seconds,
        type: entry.type,
        project_id: entry.project_id,
      }]);
    }

    if (sql.startsWith('insert into time_corrections')) {
      const correction = {
        id: this.id(),
        original_entry_id: first,
        new_entry_id: second,
        actor_id: third,
        operation: fourth,
        reason: fifth,
        created_at: new Date(this.clock),
      };
      this.corrections.push(correction);
      return this.result([correction]);
    }

    if (sql.startsWith('insert into audit_log')) {
      this.audits.push(values);
      return this.result();
    }
    if (sql.startsWith('insert into outbox_events')) {
      this.outbox.push(values);
      return this.result();
    }

    if (sql.startsWith('select to_regclass')) return this.result([{ has_leave_requests: false }]);

    if (sql.includes('from users u cross join company_settings')) {
      const rows = [...this.users].map((userId) => {
        const shift = this.shifts.find((row) => row.user_id === userId && row.ended_at === null);
        const entry = shift && this.entries.find((row) =>
          row.shift_id === shift.id && row.user_id === userId && row.status === 'active' && row.ended_at === null,
        );
        return {
          user_id: userId,
          first_name: 'Test',
          last_name: userId,
          state: shift?.current_state ?? 'off_duty',
          verified: entry?.is_verified_onsite ?? false,
          radar_category:
            shift?.current_state === 'driving'
              ? 'driving'
              : shift?.current_state === 'working'
                ? 'working'
                : shift?.current_state === 'break'
                  ? 'break'
                  : 'off_duty',
          project_id: entry?.project_id ?? null,
          state_changed_at: shift?.state_changed_at ?? null,
        };
      });
      return this.result(rows);
    }

    if (sql.startsWith('insert into work_shifts')) {
      const now = new Date(second as Date);
      this.clock = now.getTime();
      const shift: FakeShift = {
        id: this.id(),
        user_id: String(first),
        current_state: 'working',
        started_at: now,
        state_changed_at: now,
        ended_at: null,
        work_date: '2026-10-15',
        needs_review: false,
        version: 1,
      };
      this.shifts.push(shift);
      return this.result([this.shiftRow(shift)]);
    }

    if (sql.startsWith('insert into time_entries')) {
      const startedAt = new Date(fifth as Date);
      this.clock = startedAt.getTime();
      const entry: FakeEntry = {
        id: this.id(),
        shift_id: String(first),
        user_id: String(second),
        type: String(third),
        project_id: (fourth as string | null) ?? null,
        started_at: startedAt,
        ended_at: null,
        duration_seconds: null,
        status: 'active',
        is_verified_onsite: false,
      };
      this.entries.push(entry);
      return this.result([this.entryRow(entry)]);
    }

    if (sql.startsWith('update time_entries set ended_at')) {
      const entry = this.entries.find((row) => row.id === first);
      if (entry) {
        entry.ended_at = new Date(second as Date);
        this.clock = entry.ended_at.getTime();
        entry.duration_seconds = Math.floor((entry.ended_at.getTime() - entry.started_at.getTime()) / 1000);
      }
      return this.result();
    }

    if (sql.startsWith("update work_shifts set current_state = 'stopped'")) {
      const shift = this.shifts.find((row) => row.id === first && row.user_id === second);
      if (shift) {
        const stoppedAt = new Date(third as Date);
        this.clock = stoppedAt.getTime();
        shift.current_state = 'stopped';
        shift.ended_at = stoppedAt;
        shift.state_changed_at = shift.ended_at;
        shift.version += 1;
      }
      return this.result();
    }

    if (sql.startsWith('update work_shifts set current_state = $2')) {
      const shift = this.shifts.find((row) => row.id === first && row.user_id === fourth);
      if (shift) {
        const changedAt = new Date(third as Date);
        this.clock = changedAt.getTime();
        shift.current_state = String(second);
        shift.state_changed_at = changedAt;
        shift.version += 1;
      }
      return this.result();
    }

    if (sql.includes('left join time_entries e') && sql.includes('where s.user_id = $1')) {
      const shift = this.shifts
        .filter((row) => row.user_id === first && row.ended_at === null)
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      if (!shift) return this.result();
      const entry = this.entries.find(
        (row) => row.shift_id === shift.id && row.user_id === shift.user_id && row.status === 'active' && row.ended_at === null,
      );
      return this.result([{
        shift_id: shift.id,
        current_state: shift.current_state,
        started_at: shift.started_at,
        state_changed_at: shift.state_changed_at,
        work_date: shift.work_date,
        needs_review: shift.needs_review,
        version: shift.version,
        entry_id: entry?.id ?? null,
        entry_type: entry?.type ?? null,
        project_id: entry?.project_id ?? null,
        entry_started_at: entry?.started_at ?? null,
        elapsed_seconds: entry ? Math.floor((this.clock - entry.started_at.getTime()) / 1000) : null,
      }]);
    }

    if (sql.startsWith('select id as shift_id, ended_at, current_state from work_shifts')) {
      const shift = this.shifts
        .filter((row) => row.user_id === first)
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      return this.result(shift ? [{ shift_id: shift.id, ended_at: shift.ended_at, current_state: shift.current_state }] : []);
    }

    throw new Error(`Unhandled fake database query: ${sql}`);
  }

  private result(rows: Record<string, any>[] = []): QueryResult {
    return { rows, rowCount: rows.length };
  }

  private id(): string {
    this.sequence += 1;
    return `00000000-0000-4000-8000-${String(this.sequence).padStart(12, '0')}`;
  }

  private shiftRow(shift: FakeShift): Record<string, unknown> {
    return {
      id: shift.id,
      current_state: shift.current_state,
      started_at: shift.started_at,
      ended_at: shift.ended_at,
    };
  }

  private entryRow(entry: FakeEntry): Record<string, unknown> {
    return {
      id: entry.id,
      type: entry.type,
      project_id: entry.project_id,
      started_at: entry.started_at,
      is_verified_onsite: entry.is_verified_onsite,
    };
  }
}

describe('Time tracking state machine E2E', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;
  const database = new InMemoryTimeDatabase();
  let testClockTime = Date.parse('2026-10-15T08:00:00.000Z');
  const testClock = {
    now: () => {
      const current = new Date(testClockTime);
      testClockTime += 1_000;
      return current;
    },
    getTime: () => testClockTime,
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [TimeController],
      providers: [
        TimeService,
        {
          provide: ProjectsService,
          useValue: {
            getGeofence: async (projectId: string) => {
              if (projectId !== PROJECT_ID) {
                throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });
              }
              return {
                projectId,
                coordinates: { latitude: 0, longitude: 0 },
                radiusM: 100,
                status: 'active',
              };
            },
          },
        },
        TransactionService,
        { provide: ClockService, useValue: testClock },
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        RequestContextStorage,
        { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: DATABASE_POOL, useValue: database as unknown as Pool },
        // C11 stub: this spec predates the geofence integration, and its fake
        // database implements no spatial tables. Task 6 owns the real service;
        // here only the contract surface is exercised (Task 6's own suites
        // cover evaluate/record against the real implementation).
        {
          provide: GeofenceService,
          useValue: {
            evaluate: async (input: { location?: { accuracyM: number } }): Promise<GeofenceEvaluation> => ({
              outcome: input.location ? 'inside' : 'no_location',
              verified: !!input.location,
              distanceM: input.location ? 100 : undefined,
              radiusM: 150,
              thresholds: DEFAULT_GEOFENCE_THRESHOLDS,
            }),
            record: async (): Promise<void> => undefined,
            validateLocation: (): void => undefined,
          },
        },
        { provide: PROJECTS_GEOFENCE_READER, useValue: {} },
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
    database.reset();
    testClockTime = Date.parse('2026-10-15T08:00:00.000Z');
  });

  afterAll(async () => {
    await app?.close();
  });

  async function authorization(
    userId = TECHNICIAN_ID,
    role: 'owner' | 'manager' | 'technician' = 'technician',
  ): Promise<string> {
    const token = jwt.sign(
      { sub: userId, sid: `time-session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '5m', algorithm: 'HS256' },
    );
    return `Bearer ${token}`;
  }

  async function transition(
    toState: string,
    userId = TECHNICIAN_ID,
    projectId?: string,
  ) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/time/transitions',
      headers: { authorization: await authorization(userId) },
      payload: { toState, ...(projectId ? { projectId } : {}) },
    });
  }

  async function correct(payload: Record<string, unknown>, userId: string, role: 'owner' | 'manager' | 'technician') {
    return app.inject({
      method: 'POST',
      url: '/api/v1/time/corrections',
      headers: { authorization: await authorization(userId, role) },
      payload,
    });
  }

  it('blocks clock-in during approved leave and allows it after leave is cancelled or expires', async () => {
    database.approvedLeave = true;
    const blocked = await transition('working');
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ code: 'EMPLOYEE_ON_LEAVE' });
    expect(database.shifts).toHaveLength(0);
    expect(database.entries).toHaveLength(0);
    expect(database.audits).toHaveLength(0);
    expect(database.outbox).toHaveLength(0);

    database.approvedLeave = false;
    expect((await transition('working')).statusCode).toBe(201);
  });

  it('blocks resuming work during leave while permitting breaks and clock-out', async () => {
    expect((await transition('working')).statusCode).toBe(201);
    database.approvedLeave = true;
    testClockTime += 60_000;
    expect((await transition('break')).statusCode).toBe(201);
    const blocked = await transition('working');
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ code: 'EMPLOYEE_ON_LEAVE' });
    testClockTime += 60_000;
    expect((await transition('stopped')).statusCode).toBe(201);
  });

  it('records a complete shift lifecycle with timestamped segments and history', async () => {
    const segmentTimestamps: number[] = [];
    const expected = [
      { state: 'working', type: 'work' },
      { state: 'driving', type: 'travel' },
      { state: 'break', type: 'break' },
      { state: 'working', type: 'work' },
      { state: 'stopped', type: null },
    ];

    for (const [index, step] of expected.entries()) {
      const response = await transition(
        step.state,
        TECHNICIAN_ID,
        step.state === 'working' || step.state === 'driving' ? PROJECT_ID : undefined,
      );
      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.state).toBe(step.state);
      expect(Date.parse(body.transitionedAt)).not.toBeNaN();
      if (step.type) {
        expect(body.entry.type).toBe(step.type);
        const segmentStartedAt = Date.parse(body.entry.started_at);
        expect(segmentStartedAt).not.toBeNaN();
        segmentTimestamps.push(segmentStartedAt);
      } else {
        expect(body.entry).toBeNull();
      }
      if (index > 0) expect(body.shiftId).toBe(database.shifts[0]?.id);
    }

    expect(segmentTimestamps).toEqual([...segmentTimestamps].sort((a, b) => a - b));
    expect(new Set(segmentTimestamps).size).toBe(segmentTimestamps.length);

    const stateResponse = await app.inject({
      method: 'GET',
      url: '/api/v1/time/state',
      headers: { authorization: await authorization() },
    });
    expect(stateResponse.statusCode).toBe(200);
    expect(stateResponse.json()).toMatchObject({
      state: 'stopped',
      shift_id: database.shifts[0]?.id,
      ended_at: expect.any(String),
    });
    expect(database.entries.map((entry) => entry.type)).toEqual(['work', 'travel', 'break', 'work']);
    expect(database.entries.every((entry) => entry.ended_at instanceof Date)).toBe(true);
    expect(database.entries.every((entry) => Number.isInteger(entry.duration_seconds))).toBe(true);
    expect(database.shifts[0]?.ended_at).toBeInstanceOf(Date);
  });

  it('rejects an idle-to-break transition with the allowed targets', async () => {
    const response = await transition('break', IDLE_TECHNICIAN_ID);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'TIME_INVALID_TRANSITION',
      message: expect.stringContaining('Cannot transition from idle to break'),
      details: { allowed_targets: ['working'] },
    });
    expect(database.shifts).toHaveLength(0);
  });

  it('rejects a stopped-to-driving transition while allowing a new shift to start from working', async () => {
    const started = await transition('working', TECHNICIAN_ID, PROJECT_ID);
    expect(started.statusCode).toBe(201);
    const stopped = await transition('stopped');
    expect(stopped.statusCode).toBe(201);

    const invalid = await transition('driving', TECHNICIAN_ID, PROJECT_ID);
    expect(invalid.statusCode).toBe(409);
    expect(invalid.json()).toMatchObject({
      code: 'TIME_INVALID_TRANSITION',
      details: { allowed_targets: ['working'] },
    });
    expect(database.shifts).toHaveLength(1);
  });

  it('rejects values outside the transition DTO state set with HTTP 400', async () => {
    const response = await transition('idle');

    expect(response.statusCode).toBe(400);
    expect(response.json().message).toEqual(expect.arrayContaining([
      expect.stringContaining('toState'),
    ]));
  });

  it('restricts corrections to managers and owners and commits adjusted duration, audit, and outbox records', async () => {
    const started = await transition('working', TECHNICIAN_ID, PROJECT_ID);
    expect(started.statusCode).toBe(201);
    const driving = await transition('driving', TECHNICIAN_ID, PROJECT_ID);
    expect(driving.statusCode).toBe(201);
    const original = database.entries[0]!;
    const adjustedStart = '2026-10-15T07:59:00.000Z';
    const adjustedEnd = '2026-10-15T08:04:30.000Z';
    const payload = {
      operation: 'adjust_times',
      entryId: original.id,
      startedAt: adjustedStart,
      endedAt: adjustedEnd,
      reason: 'Corrected from supervisor timesheet review',
    };

    const denied = await correct(payload, TECHNICIAN_ID, 'technician');
    expect(denied.statusCode).toBe(403);
    expect(database.corrections).toHaveLength(0);

    const managerResponse = await correct(payload, MANAGER_ID, 'manager');
    expect(managerResponse.statusCode).toBe(201);
    const replacementId = managerResponse.json().replacementEntryId;
    const replacement = database.entries.find((entry) => entry.id === replacementId);
    expect(original.status).toBe('superseded');
    expect(replacement).toMatchObject({
      status: 'active',
      supersedes_id: original.id,
      duration_seconds: 330,
    });
    expect(replacement?.started_at.toISOString()).toBe(adjustedStart);
    expect(replacement?.ended_at?.toISOString()).toBe(adjustedEnd);
    expect(database.corrections).toHaveLength(1);
    expect(database.audits.some((audit) => audit[2] === 'time.corrected')).toBe(true);
    expect(database.outbox.some((event) => event[0] === 'time.corrected')).toBe(true);

    const ownerResponse = await correct({
      operation: 'adjust_times',
      entryId: replacementId,
      startedAt: adjustedStart,
      endedAt: '2026-10-15T08:05:00.000Z',
      reason: 'Owner reviewed corrected end time',
    }, OWNER_ID, 'owner');
    expect(ownerResponse.statusCode).toBe(201);
    expect(database.corrections).toHaveLength(2);
    expect(database.entries.find((entry) => entry.id === replacementId)?.status).toBe('superseded');
  });

  it('returns worker presence for working, break, and off-duty employees and distinguishes idle from stopped state', async () => {
    expect((await transition('working', TECHNICIAN_ID, PROJECT_ID)).statusCode).toBe(201);
    expect((await transition('working', BREAK_TECHNICIAN_ID, PROJECT_ID)).statusCode).toBe(201);
    expect((await transition('break', BREAK_TECHNICIAN_ID)).statusCode).toBe(201);
    expect((await transition('working', STOPPED_TECHNICIAN_ID, PROJECT_ID)).statusCode).toBe(201);
    expect((await transition('stopped', STOPPED_TECHNICIAN_ID)).statusCode).toBe(201);

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/presence',
      headers: { authorization: await authorization(MANAGER_ID, 'manager') },
    });
    expect(response.statusCode).toBe(200);
    const presence = response.json() as Array<{ user_id: string; state: string; radar_category?: string }>;
    expect(presence.find((row) => row.user_id === TECHNICIAN_ID)?.state).toBe('working');
    expect(presence.find((row) => row.user_id === BREAK_TECHNICIAN_ID)?.state).toBe('break');
    expect(presence.find((row) => row.user_id === TECHNICIAN_ID)?.radar_category).toBe('working');
    expect(presence.find((row) => row.user_id === BREAK_TECHNICIAN_ID)?.radar_category).toBe('break');
    expect(presence.find((row) => row.user_id === STOPPED_TECHNICIAN_ID)?.state).toBe('off_duty');
    expect(presence.find((row) => row.user_id === IDLE_TECHNICIAN_ID)?.state).toBe('off_duty');

    const idleState = await app.inject({
      method: 'GET', url: '/api/v1/time/state',
      headers: { authorization: await authorization(IDLE_TECHNICIAN_ID) },
    });
    const stoppedState = await app.inject({
      method: 'GET', url: '/api/v1/time/state',
      headers: { authorization: await authorization(STOPPED_TECHNICIAN_ID) },
    });
    expect(idleState.json().state).toBe('idle');
    expect(stoppedState.json().state).toBe('stopped');
  });
});
