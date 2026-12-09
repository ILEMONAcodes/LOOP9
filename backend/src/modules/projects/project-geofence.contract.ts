import type { PoolClient } from 'pg';

export type ProjectStatus = 'planned' | 'active' | 'completed' | 'archived';

/** Public geofence shape; database column names and geography encoding stay private. */
export interface ProjectGeofence {
  projectId: string;
  coordinates: {
    latitude: number;
    longitude: number;
  };
  radiusM: number;
  status: ProjectStatus;
}

export type GeofenceQueryClient = Pick<PoolClient, 'query'>;
