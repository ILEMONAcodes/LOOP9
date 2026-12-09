import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { RequestContext, RequestContextStorage } from '../../common/context/request-context.storage.js';

interface VerificationRow {
  id: string;
  user_id: string;
  time_entry_id: string;
  project_id: string | null;
  action: string;
  submitted_lat: string | number | null;
  submitted_lng: string | number | null;
  accuracy_m: string | null;
  captured_at: string | null;
  distance_m: string | null;
  radius_m: number;
  outcome: string;
  thresholds: Record<string, unknown>;
  location_purged_at: string | null;
  created_at: string;
}

export interface GeofenceVerificationView {
  id: string;
  time_entry_id: string;
  project_id: string | null;
  action: string;
  outcome: string;
  distance_m: string | null;
  radius_m: number;
  accuracy_m: string | null;
  captured_at: string | null;
  submitted: { lat: number; lng: number } | null;
  location_purged_at: string | null;
  created_at: string;
}

/**
 * AC-G4: no endpoint returns raw coordinates outside the verification-detail
 * endpoint (owner/manager only, each read audited). Technicians get their own
 * outcome without coordinates.
 */
@Injectable()
export class VerificationService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly contextStorage: RequestContextStorage,
  ) {}

  private context(): RequestContext {
    const ctx = this.contextStorage.get();
    if (!ctx) throw new UnauthorizedException('Authenticated request context is required');
    return ctx;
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

  async listForEntry(timeEntryId: string): Promise<GeofenceVerificationView[]> {
    const ctx = this.context();
    const isTechnician = ctx.role === 'technician';
    const includeCoordinates = ctx.role === 'owner' || ctx.role === 'manager';

    const views = await this.transaction(async (client) => {
      const { rows } = await client.query<VerificationRow>(
        `SELECT gv.id, gv.user_id, gv.time_entry_id, gv.project_id, gv.action,
                gv.outcome, gv.distance_m, gv.radius_m, gv.accuracy_m, gv.captured_at,
                gv.thresholds, gv.location_purged_at, gv.created_at,
                ST_Y(gv.submitted_location::geometry) AS submitted_lat,
                ST_X(gv.submitted_location::geometry) AS submitted_lng
         FROM geofence_verifications gv
         JOIN time_entries e ON e.id = gv.time_entry_id
         WHERE gv.time_entry_id = $1
           AND ($2::boolean = false OR gv.user_id = $3)
         ORDER BY gv.created_at, gv.id`,
        [timeEntryId, isTechnician, ctx.userId],
      );
      if (!rows.length) {
        // Distinguish "entry does not exist" from "not yours" without leaking
        // other users' verification data to technicians (404 for both).
        const { rows: entryRows } = await client.query(
          `SELECT id FROM time_entries WHERE id = $1`,
          [timeEntryId],
        );
        if (!entryRows[0]) throw new NotFoundException({ code: 'TIME_ENTRY_NOT_FOUND' });
        if (isTechnician) throw new NotFoundException();
        throw new ForbiddenException();
      }

      if (includeCoordinates) {
        await client.query(
          `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id)
           SELECT $1, $2, 'geo.verification_viewed', 'geofence_verification', id
           FROM geofence_verifications WHERE time_entry_id = $3`,
          [ctx.userId, ctx.role, timeEntryId],
        );
      }
      return rows;
    });

    return views.map((row) => ({
      id: row.id,
      time_entry_id: row.time_entry_id,
      project_id: row.project_id,
      action: row.action,
      outcome: row.outcome,
      // Technicians receive the outcome only; distance/accuracy would let them
      // reconstruct location geometry (PRD §9, ARCHITECTURE §6.3).
      distance_m: isTechnician ? null : row.distance_m,
      radius_m: row.radius_m,
      accuracy_m: isTechnician ? null : row.accuracy_m,
      captured_at: isTechnician ? null : row.captured_at,
      submitted: !includeCoordinates || row.submitted_lat == null || row.submitted_lng == null
        ? null
        : {
            lat: Number(row.submitted_lat),
            lng: Number(row.submitted_lng),
          },
      location_purged_at: row.location_purged_at,
      created_at: row.created_at,
    }));
  }
}
