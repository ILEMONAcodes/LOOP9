import { Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import { PROJECTS_GEOFENCE_READER } from './geo.contracts.js';
import type { ProjectsGeofenceReader } from './geo.contracts.js';
import {
  GeofenceEvaluateInput,
  GeofenceEvaluation,
  GeofenceLocationInput,
  GeofenceThresholds,
} from './geo.contracts.js';

/** PRD A3 defaults; configurable through company_settings.settings.geofence. */
export const DEFAULT_GEOFENCE_THRESHOLDS: GeofenceThresholds = {
  maxAccuracyM: 100,
  maxLocationAgeSeconds: 120,
  retainedCoordinateDays: 90,
};

export interface GeofenceRecordParams {
  timeEntryId: string;
  userId: string;
  projectId: string | null;
  action: GeofenceEvaluateInput['action'];
  location?: GeofenceLocationInput;
}

interface CompanySettingsRow {
  settings: Record<string, unknown> | null;
}

interface DistanceRow {
  distance_m: string | number | null;
}

@Injectable()
export class GeofenceService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    @Inject(PROJECTS_GEOFENCE_READER) private readonly projects: ProjectsGeofenceReader,
  ) {}

  /**
   * Read-only evaluation per ARCHITECTURE.md §6.2: no write, no open shift
   * required. Only `inside` verifies (BR-G1); other outcomes never block.
   */
  async evaluate(input: GeofenceEvaluateInput): Promise<GeofenceEvaluation> {
    this.validateLocation(input.location);

    const geofence = await this.projects.getGeofence(input.projectId);
    if (!geofence) {
      throw new UnprocessableEntityException({
        code: 'GEO_PROJECT_REQUIRED',
        message: 'The referenced project does not provide geofence data',
      });
    }
    const thresholds = await this.loadThresholds();

    if (!input.location) {
      return {
        outcome: 'no_location',
        verified: false,
        radiusM: geofence.radiusM,
        thresholds,
      };
    }

    const ageSeconds =
      Math.abs(Date.parse(input.effectiveAt) - Date.parse(input.location.capturedAt)) / 1000;
    if (!Number.isFinite(ageSeconds) || ageSeconds > thresholds.maxLocationAgeSeconds) {
      return {
        outcome: 'stale_location',
        verified: false,
        radiusM: geofence.radiusM,
        thresholds,
      };
    }

    if (input.location.accuracyM > thresholds.maxAccuracyM) {
      return {
        outcome: 'inconclusive_low_accuracy',
        verified: false,
        radiusM: geofence.radiusM,
        thresholds,
      };
    }

    const distanceM = await this.distanceMeters(
      geofence.longitude,
      geofence.latitude,
      input.location.lng,
      input.location.lat,
    );

    let outcome: GeofenceEvaluation['outcome'];
    if (distanceM + input.location.accuracyM <= geofence.radiusM) {
      outcome = 'inside';
    } else if (distanceM - input.location.accuracyM > geofence.radiusM) {
      outcome = 'outside';
    } else {
      outcome = 'inconclusive_boundary';
    }

    return {
      outcome,
      verified: outcome === 'inside',
      distanceM,
      radiusM: geofence.radiusM,
      thresholds,
    };
  }

  /**
   * Persists the verification row inside the caller's transaction, referencing
   * the segment created or closed by the transition (DDS §5). The outcome is
   * immutable: an existing row for (time_entry_id, action) is left untouched.
   */
  async record(
    tx: PoolClient,
    evaluation: GeofenceEvaluation,
    params: GeofenceRecordParams,
  ): Promise<void> {
    const location = params.location;
    await tx.query(
      `INSERT INTO geofence_verifications
        (time_entry_id, user_id, project_id, action, submitted_location,
         accuracy_m, captured_at, distance_m, radius_m, outcome, thresholds)
       VALUES ($1, $2, $3, $4,
         CASE WHEN $5::boolean THEN ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography ELSE NULL END,
         CASE WHEN $5::boolean THEN $8::numeric ELSE NULL END,
         CASE WHEN $5::boolean THEN $9::timestamptz ELSE NULL END,
         $10::numeric, $11, $12, $13::jsonb)
       ON CONFLICT (time_entry_id, action) DO NOTHING`,
      [
        params.timeEntryId,
        params.userId,
        params.projectId,
        params.action,
        location !== undefined,
        location?.lng ?? null,
        location?.lat ?? null,
        location?.accuracyM ?? null,
        location?.capturedAt ?? null,
        evaluation.distanceM ?? null,
        evaluation.radiusM,
        evaluation.outcome,
        JSON.stringify(evaluation.thresholds),
      ],
    );
  }

  /** Threshold overrides live under the documented `geofence` settings key. */
  async loadThresholds(): Promise<GeofenceThresholds> {
    const { rows } = await this.pool.query<CompanySettingsRow>(
      `SELECT settings FROM company_settings WHERE ${organizationPredicate()}`,
    );
    const settings = rows[0]?.settings ?? {};
    const overrides = (settings.geofence ?? {}) as Record<string, unknown>;
    const read = (key: keyof GeofenceThresholds): number => {
      const value = overrides[key];
      return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : DEFAULT_GEOFENCE_THRESHOLDS[key];
    };
    return {
      maxAccuracyM: read('maxAccuracyM'),
      maxLocationAgeSeconds: read('maxLocationAgeSeconds'),
      retainedCoordinateDays: read('retainedCoordinateDays'),
    };
  }

  /**
   * Distance from the stored project point to the submitted point, using
   * PostGIS geography (metres). Coordinates are passed (longitude, latitude) —
   * ST_MakePoint takes lon first (DDS §4).
   */
  private async distanceMeters(
    projectLng: number,
    projectLat: number,
    lng: number,
    lat: number,
  ): Promise<number> {
    const { rows } = await this.pool.query<DistanceRow>(
      `SELECT ST_Distance(
          ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
          ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography
        ) AS distance_m`,
      [projectLng, projectLat, lng, lat],
    );
    const distance = Number(rows[0]?.distance_m);
    if (!Number.isFinite(distance)) {
      throw new UnprocessableEntityException({ code: 'GEO_LOCATION_INVALID' });
    }
    return distance;
  }

  validateLocation(location?: GeofenceLocationInput): void {
    if (!location) return;
    if (
      !Number.isFinite(location.lat) || location.lat < -90 || location.lat > 90 ||
      !Number.isFinite(location.lng) || location.lng < -180 || location.lng > 180 ||
      !Number.isFinite(location.accuracyM) || location.accuracyM <= 0 ||
      Number.isNaN(Date.parse(location.capturedAt))
    ) {
      throw new UnprocessableEntityException({
        code: 'GEO_LOCATION_INVALID',
        message: 'Location coordinates, accuracy or capturedAt are invalid',
      });
    }
  }
}
