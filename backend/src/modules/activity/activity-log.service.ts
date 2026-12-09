import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import type { ActivityQueryDto } from './dto/activity.dto.js';

export type ActivityKind = 'error' | 'info';

export interface ActivityEntry {
  /** Short machine-readable identifier, e.g. EXPORT_FAILED, SYNC_OP_ERROR. */
  code: string;
  message: string;
  stack?: string | null;
  statusCode?: number | null;
  path?: string | null;
  method?: string | null;
  userId?: string | null;
  requestId?: string | null;
  ip?: string | null;
  context?: Record<string, unknown> | null;
}

const MESSAGE_LIMIT = 2_000;
const STACK_LIMIT = 8_000;
const CODE_LIMIT = 200;
/**
 * Identical (kind, code, message) entries within this window are suppressed:
 * failing loops retry every few seconds, and without suppression the panel floods.
 */
const REPEAT_SUPPRESSION_WINDOW = '10 minutes';
const RETENTION_DAYS = 30;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Normalized caller-provided entry; `kind` is set by the accessor. */
type WriteEntry = Omit<ActivityEntry, 'code' | 'message'> & Partial<Pick<ActivityEntry, 'code' | 'message'>>;

/**
 * ActivityLogService — append-only activity/error log backing the admin
 * panel's "Activity" view. All writes are fire-and-forget: logging must
 * never fail a request or a job, so every insert swallows its own errors
 * (they surface in the server log instead). Rows older than
 * `RETENTION_DAYS` are deleted once per day.
 */
@Injectable()
export class ActivityLogService {
  private readonly logger = new Logger(ActivityLogService.name);
  private cleanupTimer?: NodeJS.Timeout;

  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  onApplicationBootstrap(): void {
    this.cleanupTimer = setInterval(() => {
      void this.deleteExpired();
    }, CLEANUP_INTERVAL_MS);
    // A server is long-lived; an unref'd timer keeps the process shutdown clean.
    this.cleanupTimer.unref?.();
    void this.deleteExpired();
  }

  onApplicationShutdown(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  /** Record an error (server fault, failed job). Never throws. */
  error(entry: WriteEntry): void {
    this.write('error', entry);
  }

  /** Record a notable info event (export finished, etc.). Never throws. */
  info(entry: WriteEntry): void {
    this.write('info', entry);
  }

  private write(kind: ActivityKind, entry: WriteEntry): void {
    const code = (entry.code ?? 'UNSPECIFIED').slice(0, CODE_LIMIT);
    const message = (entry.message ?? '').slice(0, MESSAGE_LIMIT) || code;
    const requestId =
      typeof entry.requestId === 'string' && UUID_PATTERN.test(entry.requestId)
        ? entry.requestId.toLowerCase()
        : null;
    this.pool
      .query(
        `WITH repeat AS (
           SELECT 1 FROM activity_log
           WHERE kind = $1 AND code = $2 AND message = $3
             AND at > now() - interval '${REPEAT_SUPPRESSION_WINDOW}'
           LIMIT 1
         )
         INSERT INTO activity_log
          (kind, code, message, stack, status_code, path, method, user_id, request_id, ip, context)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, $10::inet, $11::jsonb
         WHERE NOT EXISTS (SELECT 1 FROM repeat)`,
        [
          kind,
          code,
          message,
          entry.stack ? entry.stack.slice(0, STACK_LIMIT) : null,
          entry.statusCode ?? null,
          entry.path ? entry.path.slice(0, 2_000) : null,
          entry.method ?? null,
          entry.userId ?? null,
          requestId,
          entry.ip ?? null,
          JSON.stringify(entry.context ?? {}),
        ],
      )
      .catch((error: unknown) => {
        this.logger.error(
          `Failed to write activity log (${kind}/${code}): ${this.errorMessage(error)}`,
        );
      });
  }

  /**
   * Keyset-paginated read for owner/manager (admin controller): newest first,
   * filterable by kind. Cursor is the opaque base64url of `{at, id}`.
   */
  async query(query: ActivityQueryDto): Promise<{ data: unknown[]; meta: { limit: number; nextCursor: string | null } }> {
    const limit = query.limit ?? 50;
    const params: unknown[] = [];
    const where: string[] = ['true'];
    if (query.kind) {
      params.push(query.kind);
      where.push(`kind = $${params.length}`);
    }
    if (query.cursor) {
      const cursor = this.parseCursor(query.cursor);
      params.push(cursor.at, cursor.id);
      where.push(`(at, id) < ($${params.length - 1}::timestamptz, $${params.length}::bigint)`);
    }
    params.push(limit + 1);
    const { rows } = await this.pool.query(
      `SELECT l.id, l.kind, l.code, l.message, l.stack, l.status_code, l.path,
              l.method, l.user_id, l.request_id, l.ip, l.context, l.at,
              u.first_name AS "userFirstName", u.last_name AS "userLastName", u.email AS "userEmail"
       FROM activity_log l LEFT JOIN users u ON u.id = l.user_id
       WHERE ${where.join(' AND ')}
       ORDER BY at DESC, id DESC LIMIT $${params.length}`,
      params,
    );
    const hasMore = rows.length > limit;
    const data = rows.slice(0, limit);
    const last = data.at(-1) as { at: Date; id: string } | undefined;
    const nextCursor =
      hasMore && last
        ? Buffer.from(JSON.stringify({ at: last.at, id: last.id })).toString('base64url')
        : null;
    return { data, meta: { limit, nextCursor } };
  }

  private parseCursor(raw: string): { at: Date; id: number } {
    try {
      const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString()) as { at: string; id: number };
      const at = new Date(parsed.at);
      const id = Number(parsed.id);
      if (!Number.isFinite(id) || Number.isNaN(at.getTime())) throw new Error();
      return { at, id };
    } catch {
      throw new ConflictException({ code: 'ACTIVITY_CURSOR_INVALID' });
    }
  }

  private async deleteExpired(): Promise<void> {
    try {
      await this.pool.query(
        `DELETE FROM activity_log WHERE at < now() - interval '${RETENTION_DAYS} days'`,
      );
    } catch (error) {
      this.logger.warn(`Activity log retention cleanup failed: ${this.errorMessage(error)}`);
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
