import type { PoolClient } from 'pg';
import { DEFAULT_GEOFENCE_THRESHOLDS, GeofenceService } from './geofence.service.js';
import type { GeofenceEvaluateInput, ProjectsGeofenceReader } from './geo.contracts.js';

interface FakeQuery {
  text: string;
  values: unknown[];
}

/**
 * The spatial math itself is delegated to PostGIS in production; this fake
 * answers the two reads GeofenceService performs (threshold settings and the
 * ST_Distance projection) with controlled values, and records writes.
 */
class FakeGeofenceDatabase {
  queries: FakeQuery[] = [];
  inserts: Array<{ table: string; values: unknown[] }> = [];

  settings: Record<string, unknown> = {};

  constructor(
    public readonly project: { longitude: number; latitude: number },
    public distanceM: number,
  ) {}

  async connect(): Promise<PoolClient> {
    return this as unknown as PoolClient;
  }

  release(): void {}

  async query(text: string, values: unknown[] = []): Promise<{ rows: Record<string, unknown>[]; rowCount: number }> {
    this.queries.push({ text: text.replace(/\s+/g, ' ').trim().toLowerCase(), values });
    const sql = this.queries.at(-1)!.text;

    if (sql.includes('from company_settings')) {
      return { rows: [{ settings: this.settings }], rowCount: 1 };
    }
    if (sql.startsWith('select st_distance(')) {
      // Asserts lon-first parameter order without re-implementing PostGIS math.
      const [projectLng, projectLat] = values;
      expect(projectLng).toBe(this.project.longitude);
      expect(projectLat).toBe(this.project.latitude);
      return { rows: [{ distance_m: this.distanceM }], rowCount: 1 };
    }
    if (sql.startsWith('insert into geofence_verifications')) {
      this.inserts.push({ table: 'geofence_verifications', values });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unhandled fake database query: ${sql}`);
  }

  async begin(): Promise<void> {}
}

function service(pool: FakeGeofenceDatabase): GeofenceService {
  const reader: ProjectsGeofenceReader = {
    getGeofence: async (projectId) => ({
      projectId,
      latitude: pool.project.latitude,
      longitude: pool.project.longitude,
      radiusM: 150,
    }),
  };
  return new GeofenceService(pool as never, reader);
}

function evaluateInput(overrides: Partial<GeofenceEvaluateInput> = {}): GeofenceEvaluateInput {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    action: 'clock_in',
    effectiveAt: '2026-10-15T08:00:00.000Z',
    ...overrides,
  };
}

const IN_RADIUS_LOCATION = {
  lat: 48.123,
  lng: 11.567,
  accuracyM: 20,
  capturedAt: '2026-10-15T07:59:40.000Z',
};

describe('GeofenceService (Task 6, C11)', () => {
  it('returns no_location for project transitions without a usable location', async () => {
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 0);
    const evaluation = await service(pool).evaluate(evaluateInput());

    expect(evaluation).toMatchObject({
      outcome: 'no_location',
      verified: false,
      radiusM: 150,
      thresholds: DEFAULT_GEOFENCE_THRESHOLDS,
    });
    expect(pool.queries.some((q) => q.text.includes('st_distance'))).toBe(false);
  });

  it('classifies inside when distance plus accuracy fits the radius boundary', async () => {
    // d + accuracy <= radius: 120 + 20 = 150 (radius) — the inclusive edge is inside.
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 120);
    const evaluation = await service(pool).evaluate(evaluateInput({ location: IN_RADIUS_LOCATION }));

    expect(evaluation).toMatchObject({ outcome: 'inside', verified: true, distanceM: 120 });
  });

  it('classifies outside when distance minus accuracy exceeds the radius', async () => {
    // d - accuracy > radius: 200 - 20 = 180 > 150.
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 200);
    const evaluation = await service(pool).evaluate(evaluateInput({ location: IN_RADIUS_LOCATION }));

    expect(evaluation).toMatchObject({ outcome: 'outside', verified: false, distanceM: 200 });
  });

  it('classifies inconclusive_boundary when accuracy straddles the radius', async () => {
    // d = 160: d - 20 = 140 <= 150 < 180 = d + 20 ⇒ inconclusive_boundary.
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 160);
    const evaluation = await service(pool).evaluate(evaluateInput({ location: IN_RADIUS_LOCATION }));

    expect(evaluation).toMatchObject({ outcome: 'inconclusive_boundary', verified: false });
  });

  it('never verifies with accuracy above the threshold', async () => {
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 5);
    const evaluation = await service(pool).evaluate(
      evaluateInput({ location: { ...IN_RADIUS_LOCATION, accuracyM: 150 } }),
    );

    expect(evaluation).toMatchObject({ outcome: 'inconclusive_low_accuracy', verified: false });
  });

  it('marks locations older than the allowed age as stale', async () => {
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 5);
    const evaluation = await service(pool).evaluate(
      evaluateInput({ location: { ...IN_RADIUS_LOCATION, capturedAt: '2026-10-15T07:56:00.000Z' } }),
    );

    expect(evaluation).toMatchObject({ outcome: 'stale_location', verified: false });
  });

  it('reads threshold overrides from company_settings.settings.geofence', async () => {
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 40);
    pool.settings = { geofence: { maxAccuracyM: 15, maxLocationAgeSeconds: 60, retainedCoordinateDays: 30 } };
    const evaluation = await service(pool).evaluate(evaluateInput({ location: IN_RADIUS_LOCATION }));

    expect(evaluation).toMatchObject({
      outcome: 'inconclusive_low_accuracy',
      thresholds: { maxAccuracyM: 15, maxLocationAgeSeconds: 60, retainedCoordinateDays: 30 },
    });
  });

  it('rejects malformed locations before any spatial query runs', async () => {
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 5);
    for (const location of [
      { ...IN_RADIUS_LOCATION, accuracyM: 0 },
      { ...IN_RADIUS_LOCATION, lat: 95 },
      { ...IN_RADIUS_LOCATION, lat: 95, lng: 200 },
      { ...IN_RADIUS_LOCATION, lng: -181 },
      { ...IN_RADIUS_LOCATION, capturedAt: 'not-a-date' },
    ]) {
      const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 5);
      await expect(service(pool).evaluate(evaluateInput({ location }))).rejects.toMatchObject({
        status: 422,
        response: { code: 'GEO_LOCATION_INVALID' },
      });
      expect(pool.queries.some((q) => q.text.includes('st_distance'))).toBe(false);
    }
  });

  it('persists the verification in the caller transaction without overwriting existing outcomes', async () => {
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 120);
    const svc = service(pool);
    const evaluation = await svc.evaluate(evaluateInput({ location: IN_RADIUS_LOCATION }));
    await svc.record(pool as unknown as PoolClient, evaluation, {
      timeEntryId: 'entry-1',
      userId: '11111111-1111-4111-8111-111111111111',
      projectId: '22222222-2222-4222-8222-222222222222',
      action: 'clock_in',
      location: IN_RADIUS_LOCATION,
    });

    expect(pool.inserts).toHaveLength(1);
    expect(pool.inserts[0].table).toBe('geofence_verifications');
    const sql = pool.queries.find((q) => q.text.startsWith('insert into geofence_verifications'))!;
    expect(sql.text).toContain('on conflict (time_entry_id, action) do nothing');
    // values: [entryId, userId, projectId, action, hasLocation, lng, lat, accuracy, capturedAt, distance, radius, outcome, thresholds]
    expect(sql.values[4]).toBe(true);
    expect(sql.values[6]).toBe(IN_RADIUS_LOCATION.lat);
    expect(sql.values[5]).toBe(IN_RADIUS_LOCATION.lng);
    expect(sql.values[9]).toBe(120);
    expect(sql.values[11]).toBe('inside');
  });

  it('persists no_location rows with NULL location fields', async () => {
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 0);
    const svc = service(pool);
    const evaluation = await svc.evaluate(evaluateInput());
    await svc.record(pool as unknown as PoolClient, evaluation, {
      timeEntryId: 'entry-1',
      userId: '11111111-1111-4111-8111-111111111111',
      projectId: '22222222-2222-4222-8222-222222222222',
      action: 'clock_in',
    });

    const values = pool.inserts[0].values;
    expect(values[4]).toBe(false); // hasLocation flag → NULL submitted_location
    expect(values[11]).toBe('no_location');
  });

  // Boundary matrix (ARCHITECTURE.md §6, AC-G checks): the submitted point
  // must reach PostGIS lon-first; valid extreme coordinates (poles,
  // antimeridian) pass validation and reach the spatial query.
  it('passes submitted coordinates lon-first so label swaps cannot invert the point', async () => {
    const seenValues: unknown[][] = [];
    const pool = new FakeGeofenceDatabase({ longitude: 11.5, latitude: 48.1 }, 60);
    const originalQuery = pool.query.bind(pool);
    pool.query = async (text: string, values: unknown[] = []) => {
      if (text.replace(/\s+/g, ' ').trim().toLowerCase().startsWith('select st_distance(')) {
        seenValues.push(values);
      }
      return originalQuery(text, values);
    };

    const location = { lat: 48.5, lng: 11.9, accuracyM: 20, capturedAt: IN_RADIUS_LOCATION.capturedAt };
    const evaluation = await service(pool).evaluate(evaluateInput({ location }));

    // ST_MakePoint(projectLng, projectLat, submittedLng, submittedLat).
    expect(seenValues).toEqual([[11.5, 48.1, 11.9, 48.5]]);
    expect(evaluation.outcome).toBe('inside'); // d=60 + accuracy 20 ≤ 150
  });

  it('accepts valid polar and antimeridian extremes without rejecting or short-circuiting', async () => {
    for (const location of [
      { ...IN_RADIUS_LOCATION, lat: 90, lng: 0 },
      { ...IN_RADIUS_LOCATION, lat: -90, lng: 0 },
      { ...IN_RADIUS_LOCATION, lat: 0, lng: 180 },
      { ...IN_RADIUS_LOCATION, lat: 0, lng: -180 },
    ]) {
      const pool = new FakeGeofenceDatabase({ longitude: 0, latitude: 89 }, 100);
      await expect(service(pool).evaluate(evaluateInput({ location }))).resolves.toBeDefined();
      expect(pool.queries.some((q) => q.text.includes('st_distance'))).toBe(true);
    }
  });
});
