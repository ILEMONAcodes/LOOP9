import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { RequestContext, RequestContextStorage } from '../../common/context/request-context.storage.js';
import { SYNC_ERROR_CODES } from './sync.contracts.js';

interface LedgerRow {
  id: string;
  user_id: string;
  op_id: string;
  status: string;
  error_code: string | null;
  result: unknown;
}

interface ConflictRow {
  id: string;
  status: string;
  conflict_type: string;
  details: Record<string, unknown>;
  entity_type: string;
  entity_id: string | null;
  op_id: string | null;
  op_type: string | null;
  client_ts: Date | string | null;
  effective_ts: Date | string | null;
  created_at: Date | string;
  resolved_at: Date | string | null;
  resolved_by: string | null;
}

/**
 * Reconciliation endpoints (ARCHITECTURE.md §7): `GET /sync/ops/:op_id` (own
 * operation), `GET /sync/conflicts` (manager/owner) and
 * `POST /sync/conflicts/:id/resolve`.
 */
@Injectable()
export class SyncService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly contextStorage: RequestContextStorage,
  ) {}

  private context(): RequestContext {
    const ctx = this.contextStorage.get();
    if (!ctx) {
      throw new UnauthorizedException('Authenticated request context is required');
    }
    return ctx;
  }

  async getOperation(opId: string): Promise<Record<string, unknown>> {
    const ctx = this.context();
    const { rows } = await this.pool.query<LedgerRow>(
      `SELECT id, user_id, op_id, device_id, batch_id, device_seq, op_type,
              entity_key, payload, client_ts, batch_sent_at,
              server_received_at, effective_ts, clock_offset_ms, status,
              error_code, result, processed_at, protocol_version
       FROM sync_ledger WHERE op_id = $1`,
      [opId],
    );
    const row = rows[0];
    if (!row || row.user_id !== ctx.userId) {
      // 404 keeps other users' ledger rows invisible (Arch §9).
      throw new NotFoundException({ code: SYNC_ERROR_CODES.OP_NOT_FOUND });
    }
    return row as unknown as Record<string, unknown>;
  }

  async listConflicts(status: string | undefined): Promise<Record<string, unknown>> {
    void this.context();
    const { rows } = await this.pool.query<ConflictRow>(
      `SELECT c.id, c.user_id, c.entity_type, c.entity_id, c.conflict_type,
              c.details, c.status, c.resolved_by, c.resolved_at, c.created_at,
              l.op_id, l.op_type, l.client_ts, l.effective_ts
       FROM sync_conflicts c
       LEFT JOIN sync_ledger l ON l.id = c.sync_ledger_id
       WHERE ($1::text IS NULL OR c.status = $1::text)
       ORDER BY c.created_at DESC, c.id
       LIMIT 200`,
      [status ?? null],
    );
    return rows as unknown as Record<string, unknown>;
  }

  async resolveConflict(
    conflictId: string,
    nextStatus: 'resolved' | 'dismissed',
    note: string | undefined,
  ): Promise<Record<string, unknown>> {
    const ctx = this.context();
    const { rows } = await this.pool.query<ConflictRow>(
      `UPDATE sync_conflicts
       SET status = $2, resolved_by = $3, resolved_at = now(),
           details = details || $4::jsonb
       WHERE id = $1 AND status = 'open'
       RETURNING id, user_id, entity_type, entity_id, conflict_type,
                 details, status, resolved_by, resolved_at, created_at`,
      [
        conflictId,
        nextStatus,
        ctx.userId,
        JSON.stringify(note ? { resolution_note: note } : {}),
      ],
    );
    if (!rows[0]) {
      throw new NotFoundException({ code: 'SYNC_CONFLICT_NOT_FOUND' });
    }
    return rows[0] as unknown as Record<string, unknown>;
  }
}
