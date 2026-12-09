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
import { PROJECTS_GEOFENCE_READER } from '../src/modules/geo/geo.contracts.js';
import { GeoController } from '../src/modules/geo/geo.controller.js';
import { GeofenceService } from '../src/modules/geo/geofence.service.js';
import { VerificationService } from '../src/modules/geo/verification.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { TimeController } from '../src/modules/time/time.controller.js';
import { TimeService } from '../src/modules/time/time.service.js';

const JWT_SECRET = 'geo-e2e-only-secret-with-more-than-32-characters';
const TECHNICIAN_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const OTHER_TECHNICIAN_ID = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
const MANAGER_ID = '0e5b7514-9fdd-4c90-ae65-5fe1e9d615ac';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const RADIUS_M = 150;

// The service compares capturedAt against the real server clock.
// Fresh captures must be near now() to be considered current.
const location = (): {
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
} => ({
  lat: 48.123,
  lng: 11.567,
  accuracyM: 20,
  capturedAt: new Date(Date.now() - 20_000).toISOString(),
});

const staleLocation = (): {
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
} => ({
  ...location(),
  capturedAt: new Date(Date.now() - 200_000).toISOString(),
});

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
};

type StoredVerification = {
  time_entry_id: string;
  user_id: string;
  project_id: string | null;
  action: string;
  has_location: boolean;
  accuracy_m: number | null;
  captured_at: string | null;
  distance_m: number | null;
  radius_m: number;
  outcome: string;
};

type QueryResult = {
  rows: Record<string, any>[];
  rowCount: number;
};

class FakeGeoDatabase {
  users = new Set<string>([TECHNICIAN_ID, OTHER_TECHNICIAN_ID, MANAGER_ID]);

  shifts: Array<{
    id: string;
    user_id: string;
    current_state: string;
    ended_at: Date | null;
    version: number;
  }> = [];

  entries: FakeEntry[] = [];
  verifications: StoredVerification[] = [];

  outboxEvents: Array<{
    event_type: string;
    payload: Record<string, unknown>;
  }> = [];

  auditActions: string[] = [];

  /** ST_Distance is controlled per test; production uses PostGIS. */
  distanceM = 100;

  private sequence = 0;
  private clock = Date.parse('2026-10-15T08:00:00.000Z');

  async connect(): Promise<PoolClient> {
    return this as unknown as PoolClient;
  }

  release(): void {}

  reset(): void {
    this.shifts = [];
    this.entries = [];
    this.verifications = [];
    this.outboxEvents = [];
    this.auditActions = [];
    this.distanceM = 100;
    this.sequence = 0;
    this.clock = Date.parse('2026-10-15T08:00:00.000Z');
  }

  async query(text: string, values: unknown[] = []): Promise<QueryResult> {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase();

    if (sql === "select timezone from company_settings where organization_id = nullif(current_setting('app.organization_id', true), '')::uuid") {
      return this.result([{ timezone: 'Europe/Berlin' }]);
    }
    if (sql.includes('from leave_day_allocations a')) return this.result();
    const [first, second, third] = values;

    if (/^(begin|commit|rollback)$/.test(sql) || sql.startsWith('select set_config') || sql === 'set local role app_tenant') {
      return this.result();
    }

    if (sql.includes('from users') && sql.includes('for update')) {
      return this.result(this.users.has(String(first)) ? [{ id: first }] : []);
    }

    if (
      sql.includes('from work_shifts where user_id = $1 and ended_at is null')
    ) {
      const shift = this.shifts.find(
        (row) => row.user_id === first && row.ended_at === null,
      );

      return this.result(
        shift ? [{ id: shift.id, current_state: shift.current_state }] : [],
      );
    }

    if (
      sql.includes('from work_shifts') &&
      sql.includes('ended_at is not null')
    ) {
      const previous = this.shifts
        .filter((row) => row.user_id === first && row.ended_at !== null)
        .at(-1);

      return this.result(previous ? [{ id: previous.id }] : []);
    }

    if (sql.includes('from time_entries') && sql.includes("type = 'work'")) {
      const entry = this.entries
        .filter(
          (row) =>
            row.shift_id === first &&
            row.user_id === second &&
            row.type === 'work',
        )
        .at(-1);

      return this.result(entry ? [{ project_id: entry.project_id }] : []);
    }

    if (sql.includes('from time_entries') && sql.includes('for update')) {
      const entry = this.entries.find(
        (row) =>
          row.shift_id === first &&
          row.user_id === second &&
          row.status === 'active' &&
          row.ended_at === null,
      );

      return this.result(
        entry
          ? [
              {
                id: entry.id,
                type: entry.type,
                project_id: entry.project_id,
              },
            ]
          : [],
      );
    }

    if (sql.startsWith('select id from projects')) {
      return this.result([{ id: first }]);
    }

    if (sql.includes("select settings from company_settings where organization_id = nullif(current_setting('app.organization_id', true), '')::uuid")) {
      return this.result([{ settings: {} }]);
    }

    if (sql.startsWith('select st_distance(')) {
      // Parameter order: project lon, project lat, submitted lon, submitted lat.
      expect(values[0]).toBeTypeOf('number');
      return this.result([{ distance_m: this.distanceM }]);
    }

    if (sql.startsWith('insert into work_shifts')) {
      const shift = {
        id: this.id('shift'),
        user_id: String(first),
        current_state: 'working',
        ended_at: null,
        version: 1,
      };

      this.shifts.push(shift);

      return this.result([
        {
          id: shift.id,
          current_state: 'working',
          started_at: this.now(),
          ended_at: null,
        },
      ]);
    }

    if (sql.startsWith('insert into time_entries')) {
      const entry: FakeEntry = {
        id: this.id('entry'),
        shift_id: String(first),
        user_id: String(second),
        type: String(third),
        project_id: (values[3] as string | null) ?? null,
        started_at: this.now(),
        ended_at: null,
        duration_seconds: null,
        status: 'active',
        // Values: shift, user, type, project, started_at, is_verified_onsite.
        is_verified_onsite: Boolean(values[5]),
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

    if (sql.startsWith('update time_entries set ended_at')) {
      const entry = this.entries.find((row) => row.id === first);

      if (entry) {
        entry.ended_at = this.now();
        entry.duration_seconds = Math.floor(
          (entry.ended_at.getTime() - entry.started_at.getTime()) / 1000,
        );
      }

      return this.result();
    }

    if (sql.startsWith("update work_shifts set current_state = 'stopped'")) {
      const shift = this.shifts.find(
        (row) =>
          row.id === first && row.user_id === second && row.ended_at === null,
      );

      if (shift) {
        shift.current_state = 'stopped';
        shift.ended_at = this.now();
        shift.version += 1;
      }

      return this.result();
    }

    if (sql.startsWith('update work_shifts set current_state = $2')) {
      const shift = this.shifts.find(
        (row) =>
          row.id === first &&
          row.user_id === values[3] &&
          row.ended_at === null,
      );

      if (shift) {
        shift.current_state = String(second);
        shift.version += 1;
      }

      return this.result();
    }

    if (sql.startsWith('insert into geofence_verifications')) {
      // Values: entry, user, project, action, hasLocation, lng, lat,
      // accuracy, captured, distance, radius, outcome, thresholds.
      this.verifications.push({
        time_entry_id: String(first),
        user_id: String(second),
        project_id: (third as string | null) ?? null,
        action: String(values[3]),
        has_location: Boolean(values[4]),
        accuracy_m: values[4] ? Number(values[7]) : null,
        captured_at: values[4] ? String(values[8]) : null,
        distance_m: values[9] === null ? null : Number(values[9]),
        radius_m: Number(values[10]),
        outcome: String(values[11]),
      });

      return this.result();
    }

    if (sql.startsWith('insert into outbox_events')) {
      this.outboxEvents.push({
        event_type: String(first),
        payload: JSON.parse(String(values[3] ?? values[2])),
      });

      return this.result();
    }

    if (sql.startsWith('insert into audit_log')) {
      this.auditActions.push(
        /'[a-z.]*'?/.test(sql) && sql.includes("'geo.verification_viewed'")
          ? 'geo.verification_viewed'
          : String(values[2]),
      );

      return this.result();
    }

    // VerificationService.listForEntry: main read + existence probe.
    if (
      sql.includes('from geofence_verifications gv') &&
      sql.includes('join time_entries e')
    ) {
      const isTechnician = Boolean(second);

      const scoped = this.verifications.filter(
        (row) =>
          row.time_entry_id === String(first) &&
          (!isTechnician || row.user_id === String(third)),
      );

      return this.result(
        scoped.map((row) => ({
          id: this.id('verification-row'),
          user_id: row.user_id,
          time_entry_id: row.time_entry_id,
          project_id: row.project_id,
          action: row.action,
          outcome: row.outcome,
          distance_m: row.distance_m,
          radius_m: row.radius_m,
          accuracy_m: row.accuracy_m,
          captured_at: row.captured_at,
          thresholds: {},
          location_purged_at: null,
          created_at: new Date(this.clock),
          submitted_lat: row.has_location ? 48.123 : null,
          submitted_lng: row.has_location ? 11.567 : null,
        })),
      );
    }

    if (sql.startsWith('select id from time_entries where id = $1')) {
      return this.result(
        this.entries.some((row) => row.id === String(first))
          ? [{ id: first }]
          : [],
      );
    }

    throw new Error(`Unhandled fake database query: ${sql}`);
  }

  private result(rows: Record<string, any>[] = []): QueryResult {
    return { rows, rowCount: rows.length };
  }

  private now(): Date {
    const value = new Date(this.clock);
    this.clock += 1_000;
    return value;
  }

  private id(prefix: string): string {
    // Deterministic, route-compatible UUIDs built from hex counters.
    const hex = (++this.sequence).toString(16).padStart(8, '0');
    const prefixChar = prefix[0].padEnd(4, 'b');

    return `${prefixChar}${hex.slice(4)}-0000-4000-8000-${hex}00000000`.slice(
      0,
      36,
    );
  }
}

describe('Geofencing E2E (Task 6)', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const database = new FakeGeoDatabase();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({}),
      ],
      controllers: [TimeController, GeoController],
      providers: [
        TimeService,
        GeofenceService,
        VerificationService,
        TransactionService,
        {
          provide: ClockService,
          useValue: {
            now: () => new Date(),
          },
        },
        {
          provide: ProjectsService,
          useValue: {
            getGeofence: async (projectId: string) => ({
              projectId,
              coordinates: {
                latitude: 48.1,
                longitude: 11.5,
              },
              radiusM: RADIUS_M,
              status: 'active',
            }),
          },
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
        {
          provide: DATABASE_POOL,
          useValue: database as unknown as Pool,
        },
        {
          provide: PROJECTS_GEOFENCE_READER,
          useValue: {
            getGeofence: async (projectId: string) => ({
              projectId,
              latitude: 48.1,
              longitude: 11.5,
              radiusM: RADIUS_M,
            }),
          },
        },
      ],
    }).compile();

    app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );

    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    await app.init();
    jwt = app.get(JwtService);
  });

  beforeEach(() => database.reset());

  afterAll(async () => {
    await app?.close();
  });

  async function token(
    userId: string,
    role: 'owner' | 'manager' | 'technician',
  ): Promise<string> {
    return jwt.sign(
      { sub: userId, sid: `geo-session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      {
        secret: JWT_SECRET,
        expiresIn: '5m',
        algorithm: 'HS256',
      },
    );
  }

  async function transition(
    toState: string,
    userId: string,
    extra: Record<string, unknown> = {},
  ) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/time/transitions',
      headers: {
        authorization: `Bearer ${await token(userId, 'technician')}`,
      },
      payload: { toState, ...extra },
    });

    if (response.statusCode >= 400) {
      console.error('Transition failed:', {
        toState,
        statusCode: response.statusCode,
        body: response.body,
      });
    }

    return response;
  }

  it('AC-G1: first clock-in inside the radius creates shift, segment and verification in one command', async () => {
    database.distanceM = 100;

    const response = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    });

    expect(response.statusCode).toBe(201);

    const body = response.json();

    expect(body.verified).toBe(true);
    expect(body.verificationOutcome).toBe('inside');
    expect(body.entry.is_verified_onsite).toBe(true);

    expect(database.shifts).toHaveLength(1);
    expect(database.entries).toHaveLength(1);
    expect(database.verifications).toHaveLength(1);

    expect(database.verifications[0]).toMatchObject({
      time_entry_id: database.entries[0].id,
      user_id: TECHNICIAN_ID,
      project_id: PROJECT_ID,
      action: 'clock_in',
      outcome: 'inside',
      distance_m: 100,
      radius_m: RADIUS_M,
      accuracy_m: 20,
    });

    expect(database.outboxEvents.map((event) => event.event_type)).toEqual(
      expect.arrayContaining(['time.shift.started', 'geofence.verified']),
    );

    // Coordinates must never appear in events or audit payloads.
    expect(JSON.stringify(database.outboxEvents)).not.toContain('48.123');
  });

  it('AC-G2: accuracy equal to the radius is inconclusive; the shift is still created', async () => {
    database.distanceM = 100;

    const response = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: { ...location(), accuracyM: 150 },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      verified: false,
      verificationOutcome: 'inconclusive_low_accuracy',
    });

    expect(database.shifts).toHaveLength(1);
    expect(database.entries[0].is_verified_onsite).toBe(false);
  });

  it('classifies boundary outcomes from distance and accuracy edges', async () => {
    database.distanceM = 160;

    const boundary = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    });

    expect(boundary.json().verificationOutcome).toBe('inconclusive_boundary');

    database.reset();
    database.distanceM = 200;

    const outside = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    });

    expect(outside.statusCode).toBe(201);
    expect(outside.json()).toMatchObject({
      verified: false,
      verificationOutcome: 'outside',
    });

    expect(database.entries[0].is_verified_onsite).toBe(false);
  });

  it('marks too-old captures as stale_location and never retro-verifies', async () => {
    const response = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: staleLocation(),
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      verified: false,
      verificationOutcome: 'stale_location',
    });

    expect(database.verifications[0].outcome).toBe('stale_location');
    expect(database.verifications[0].has_location).toBe(true);
  });

  it('AC-G3/G5: a location on a break transition is rejected; the command stores nothing', async () => {
    await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
    });

    const response = await transition('break', TECHNICIAN_ID, {
      location: location(),
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      code: 'GEO_LOCATION_NOT_PERMITTED',
    });

    expect(database.entries).toHaveLength(1);
    expect(database.verifications).toHaveLength(1);
  });

  it('AC-G3: ending a break with a location is rejected — permission is per action, not per state', async () => {
    await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
    });
    await transition('break', TECHNICIAN_ID);

    const response = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      code: 'GEO_LOCATION_NOT_PERMITTED',
    });

    expect(database.entries).toHaveLength(2);
    expect(database.verifications).toHaveLength(1);
  });

  it('rejects a located clock-in without a project as GEO_PROJECT_REQUIRED', async () => {
    const response = await transition('working', TECHNICIAN_ID, {
      location: location(),
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      code: 'GEO_PROJECT_REQUIRED',
    });

    expect(database.shifts).toHaveLength(0);
    expect(database.verifications).toHaveLength(0);
  });

  it('records no_location verifications for project clock-ins without a location', async () => {
    const response = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      verified: false,
      verificationOutcome: 'no_location',
    });

    expect(database.verifications[0]).toMatchObject({
      action: 'clock_in',
      outcome: 'no_location',
      has_location: false,
    });
  });

  it('verifies site_departure against the project being left and clock_out against the closing segment', async () => {
    database.distanceM = 100;

    await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    });

    database.distanceM = 25;

    const departure = await transition('driving', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    });

    expect(departure.statusCode).toBe(201);
    expect(departure.json().verificationOutcome).toBe('inside');

    expect(database.verifications[1]).toMatchObject({
      action: 'site_departure',
      outcome: 'inside',
    });

    // The closed work segment retains its verification; travel is not flagged.
    expect(database.entries[0].is_verified_onsite).toBe(true);
    expect(database.entries[1].is_verified_onsite).toBe(false);

    const clockOut = await transition('stopped', TECHNICIAN_ID, {
      location: location(),
    });

    expect(clockOut.statusCode).toBe(201);
    expect(clockOut.json().verificationOutcome).toBe('inside');

    expect(database.verifications[2]).toMatchObject({
      action: 'clock_out',
      time_entry_id: database.entries[1].id,
      outcome: 'inside',
    });
  });

  it('AC-G4: owner/manager read verification coordinates with an audited view; technicians get outcome only', async () => {
    database.distanceM = 100;

    const entryId = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    }).then((response) => response.json().entry.id as string);

    const managerView = await app.inject({
      method: 'GET',
      url: `/api/v1/time/entries/${entryId}/verification`,
      headers: {
        authorization: `Bearer ${await token(MANAGER_ID, 'manager')}`,
      },
    });

    expect(managerView.statusCode).toBe(200);

    const managerData = managerView.json();

    expect(managerData[0]).toMatchObject({
      outcome: 'inside',
      submitted: { lat: 48.123, lng: 11.567 },
    });

    expect(database.auditActions).toContain('geo.verification_viewed');

    const technicianView = await app.inject({
      method: 'GET',
      url: `/api/v1/time/entries/${entryId}/verification`,
      headers: {
        authorization: `Bearer ${await token(TECHNICIAN_ID, 'technician')}`,
      },
    });

    expect(technicianView.statusCode).toBe(200);

    const technicianData = technicianView.json();

    expect(technicianData[0].outcome).toBe('inside');
    expect(technicianData[0].submitted).toBeNull();
    expect(JSON.stringify(technicianData)).not.toContain('11.567');
    expect(technicianData[0].distance_m).toBeNull();
  });

  it('hides other users verifications from technicians (404, no leak)', async () => {
    const entryId = await transition('working', TECHNICIAN_ID, {
      projectId: PROJECT_ID,
      location: location(),
    }).then((response) => response.json().entry.id as string);

    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/time/entries/${entryId}/verification`,
      headers: {
        authorization: `Bearer ${await token(OTHER_TECHNICIAN_ID, 'technician')}`,
      },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).not.toMatchObject({
      outcome: expect.anything(),
    });
  });
});
