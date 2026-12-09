/**
 * C11 geofence contract (ARCHITECTURE.md §6.2) plus the consumer-side interface
 * for the project geofence accessor documented in IMPLEMENTATION_PLAN.md Task 3:
 * "`ProjectsService.getGeofence(projectId)` used by Task 6".
 *
 * The real Projects service is owned by Developer 1. Until it exists under that
 * name, GeoModule consumes this token so only the provider binding changes when
 * it lands.
 */

export type GeofenceAction = 'clock_in' | 'site_arrival' | 'site_departure' | 'clock_out';

export type GeofenceOutcome =
  | 'inside'
  | 'outside'
  | 'inconclusive_low_accuracy'
  | 'inconclusive_boundary'
  | 'stale_location'
  | 'no_location';

export interface GeofenceLocationInput {
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
}

/** Documented as `GeofenceEvaluateInput` in ARCHITECTURE.md §6.2. */
export interface GeofenceEvaluateInput {
  userId: string;
  projectId: string;
  action: GeofenceAction;
  location?: GeofenceLocationInput;
  effectiveAt: string;
}

/**
 * Thresholds read from `company_settings.settings` (PRD A3: max accuracy 100 m,
 * location age ≤ 120 s, configurable). Key names documented in
 * src/modules/geo/README.md for product confirmation.
 */
export interface GeofenceThresholds {
  maxAccuracyM: number;
  maxLocationAgeSeconds: number;
  retainedCoordinateDays: number;
}

/** Documented as `GeofenceEvaluation` in ARCHITECTURE.md §6.2. */
export interface GeofenceEvaluation {
  outcome: GeofenceOutcome;
  verified: boolean;
  distanceM?: number;
  radiusM: number;
  thresholds: GeofenceThresholds;
}

/** Normalized view over the project master data owned by Developer 1. */
export interface ProjectGeofence {
  projectId: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

/**
 * Consumer-side slice of the documented `ProjectsService.getGeofence(projectId)`
 * contract (Task 3 deliverables). Returns undefined/throws when the project
 * does not exist.
 */
export interface ProjectsGeofenceReader {
  getGeofence(projectId: string): Promise<ProjectGeofence | undefined>;
}

export const PROJECTS_GEOFENCE_READER = Symbol('PROJECTS_GEOFENCE_READER');
