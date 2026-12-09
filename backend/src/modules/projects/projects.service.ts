import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Pool } from 'pg';
import { RequestContextStorage } from '../../common/context/request-context.storage.js';
import { DATABASE_POOL } from '../../database/database.constants.js';
import type {
  GeofenceQueryClient,
  ProjectGeofence,
  ProjectStatus,
} from './project-geofence.contract.js';

interface GeofenceRow {
  project_id: string;
  latitude: number | string;
  longitude: number | string;
  radius_m: number | string;
  status: ProjectStatus;
}

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    @Optional() private readonly contexts?: RequestContextStorage,
  ) {}

  async getGeofence(projectId: string, client?: GeofenceQueryClient): Promise<ProjectGeofence> {
    const executor = client ?? this.pool;
    const organizationId = this.contexts?.get()?.organizationId ?? null;
    const { rows } = await executor.query<GeofenceRow>(
      `SELECT id AS project_id,
              ST_Y(location::geometry) AS latitude,
              ST_X(location::geometry) AS longitude,
              geofence_radius_m AS radius_m,
              status
       FROM projects
       WHERE id = $1 AND deleted_at IS NULL
         AND ($2::uuid IS NULL OR organization_id = $2::uuid)`,
      [projectId, organizationId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });

    return {
      projectId: row.project_id,
      coordinates: {
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
      },
      radiusM: Number(row.radius_m),
      status: row.status,
    };
  }
}
