import {
  ConflictException,
  Inject,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';
import { ActivityLogService } from '../activity/activity-log.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type {
  SyncBatchRequest,
  SyncBatchResponse,
  SyncErrorClassification,
  SyncHandler,
  SyncHandlerMap,
  SyncOperation,
  SyncOperationContext,
  SyncOperationResult,
} from './sync.contracts.js';
import {
  SYNC_ERROR_CODES,
  SYNC_HANDLER_REGISTRY,
  SYNC_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from './sync.contracts.js';
import {
  classifyClientTimestamp,
  computeClockOffsetMs,
  computeEffectiveTs,
  SYNC_DEFAULT_MAX_OFFLINE_AGE_DAYS,
} from './sync.timestamps.js';

/** Request limits (ARCHITECTURE.md §7): ≤ 100 operations, ≤ 1 MB. */
const MAX_OPERATIONS = 100;
const MAX_BATCH_BYTES = 1_000_000;

interface LedgerRow {
  id: string;
  user_id: string;
  status: string;
  error_code: string | null;
  result: unknown;
}

interface CompanySettingsRow {
  settings: Record<string, unknown> | null;
}

/** Internal outcome of a per-op transaction. */
type OpOutcome =
  | { kind: 'applied'; result: unknown }
  | { kind: 'duplicate'; originalStatus: string; result: unknown }
  | { kind: 'error'; code: string }
  | { kind: 'rejected'; code: string; conflictId: string | null }
  | { kind: 'conflict'; code: string; conflictId: string | null };

interface OpFailureState {
  /** A permanent time failure blocks later time ops of the user (rule 3). */
  timeFailureOpId: string | null;
  /** Per-entity blocks keyed by client entity_key. */
  blockedEntityKeys: Map<string, string>;
}

/**
 * Batch sync engine (ARCHITECTURE.md §7). Processes operations sequentially in
 * `device_seq` order, each in its own transaction: `INSERT sync_ledger` +
 * domain command + audit + outbox rows. No batch atomicity — a crash mid-batch
 * leaves completed operations committed and the ledger turns the resend into
 * duplicates (AC-S1, AC-S3). At-least-once from the client, idempotent by
 * `op_id`, exactly-once business effects.
 */
@Injectable()
export class SyncBatchEngine {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
    private readonly clock: ClockService,
    private readonly activity: ActivityLogService,
    @Inject(SYNC_HANDLER_REGISTRY) private readonly handlers: SyncHandlerMap,
  ) {}

  /**
   * Envelope validation and batch processing. Envelope errors (unsupported
   * protocol version, oversized batch) reject the whole request before any
   * operation runs; per-operation failures never abort the batch.
   */
  async processBatch(
    user: Pick<AuthenticatedUser, 'sub' | 'role'>,
    request: SyncBatchRequest,
  ): Promise<SyncBatchResponse> {
    if (!SUPPORTED_PROTOCOL_VERSIONS.includes(request.protocol_version as never)) {
      throw new ConflictException({
        code: SYNC_ERROR_CODES.PROTOCOL_UNSUPPORTED,
        message: `Supported sync protocol versions: ${SUPPORTED_PROTOCOL_VERSIONS.join(', ')} (request: ${SYNC_PROTOCOL_VERSION})`,
      });
    }

    const operations = request.operations ?? [];
    const byteLength = Buffer.byteLength(JSON.stringify(operations));
    if (operations.length > MAX_OPERATIONS || byteLength > MAX_BATCH_BYTES) {
      throw new PayloadTooLargeException({
        code: SYNC_ERROR_CODES.BATCH_TOO_LARGE,
        detail: {
          reason: operations.length > MAX_OPERATIONS ? 'max_operations' : 'max_bytes',
          limit: operations.length > MAX_OPERATIONS ? `${MAX_OPERATIONS} operations` : `${MAX_BATCH_BYTES} bytes`,
        },
      });
    }

    const serverReceivedAt = this.clock.now();
    const clockOffsetMs = computeClockOffsetMs(
      serverReceivedAt.getTime(),
      request.sent_at,
    );
    const maxOfflineAgeDays = await this.loadMaxOfflineAgeDays();

    // Rule 1: process sequentially in device_seq order.
    const ordered = [...operations].sort((a, b) => a.device_seq - b.device_seq);

    const failures: OpFailureState = {
      timeFailureOpId: null,
      blockedEntityKeys: new Map(),
    };
    const seenSequences = new Set<number>();

    const results: SyncOperationResult[] = [];
    for (let index = 0; index < ordered.length; index += 1) {
      results.push(
        await this.processOperation({
          op: ordered[index],
          user,
          request,
          serverReceivedAt,
          clockOffsetMs,
          maxOfflineAgeDays,
          failures,
          seenSequences,
        }),
      );
    }

    return {
      batch_id: request.batch_id,
      server_time: serverReceivedAt.toISOString(),
      clock_offset_ms: clockOffsetMs,
      results,
    };
  }

  private async processOperation(params: {
    op: SyncOperation;
    user: Pick<AuthenticatedUser, 'sub' | 'role'>;
    request: SyncBatchRequest;
    serverReceivedAt: Date;
    clockOffsetMs: number;
    maxOfflineAgeDays: number;
    failures: OpFailureState;
    seenSequences: Set<number>;
  }): Promise<SyncOperationResult> {
    const { op, user, request, failures } = params;
    const base: Omit<SyncOperationResult, 'status'> = {
      op_id: op.op_id,
      device_seq: op.device_seq,
      op_type: op.op_type,
    };

    const handlerContext: SyncOperationContext = {
      op,
      handlerContext: { userId: user.sub, role: user.role },
      clientTs: new Date(op.client_ts),
      effectiveTs: computeEffectiveTs(
        new Date(op.client_ts),
        params.clockOffsetMs,
      ),
      clockOffsetMs: params.clockOffsetMs,
      serverReceivedAt: params.serverReceivedAt,
      batch: {
        batchId: request.batch_id,
        deviceId: request.device_id,
        sentAt: request.sent_at,
      },
      protocolVersion: request.protocol_version,
    };
    const isTimeOperation = op.op_type.startsWith('time.');

    // Rule 3: dependency skipping. Blocked operations are unrecorded — the
    // client keeps them queued and retries later (AC-S2).
    const dependency =
      (isTimeOperation ? failures.timeFailureOpId : null) ??
      (op.entity_key ? failures.blockedEntityKeys.get(op.entity_key) ?? null : null);

    if (dependency && dependency !== op.op_id) {
      return { ...base, status: 'skipped_dependency', depends_on: dependency };
    }

    // Duplicate replay: the ledger answers without reapplying the effect.
    const existing = await this.findLedgerRow(op.op_id);
    if (existing) {
      if (existing.user_id !== user.sub) {
        // op_id already present for a different user ⇒ owner mismatch.
        return {
          ...base,
          status: 'rejected',
          code: SYNC_ERROR_CODES.OP_OWNER_MISMATCH,
        };
      }
      return {
        ...base,
        status: 'duplicate',
        original_status: existing.status,
        result: existing.result ?? undefined,
      };
    }

    // Rule 1: duplicate device_seq within one batch ⇒ SYNC_SEQ_INVALID.
    if (params.seenSequences.has(op.device_seq)) {
      return this.rejectPreHandler({
        base,
        op,
        user,
        request,
        handlerContext,
        serverReceivedAt: params.serverReceivedAt,
        clockOffsetMs: params.clockOffsetMs,
        errorCode: SYNC_ERROR_CODES.SEQ_INVALID,
        conflictType: undefined,
        isTimeOperation,
        failures,
      });
    }
    params.seenSequences.add(op.device_seq);

    // Rule 6: the skew-corrected effective instant is what gets validated —
    // a 2 h fast client is corrected before the check, so nothing is ever
    // future-dated (AC-S4); beyond 2 min future or older than max_offline_age
    // the op is rejected SYNC_TIMESTAMP_INVALID.
    const timestampVerdict = classifyClientTimestamp(
      handlerContext.effectiveTs,
      params.serverReceivedAt.getTime(),
      params.maxOfflineAgeDays,
    );
    if (timestampVerdict !== 'ok') {
      return this.rejectPreHandler({
        base,
        op,
        user,
        request,
        handlerContext,
        serverReceivedAt: params.serverReceivedAt,
        clockOffsetMs: params.clockOffsetMs,
        errorCode: SYNC_ERROR_CODES.TIMESTAMP_INVALID,
        conflictType: undefined,
        isTimeOperation,
        failures,
      });
    }

    const handler = this.handlers.get(op.op_type);
    if (!handler) {
      return this.rejectPreHandler({
        base,
        op,
        user,
        request,
        handlerContext,
        serverReceivedAt: params.serverReceivedAt,
        clockOffsetMs: params.clockOffsetMs,
        errorCode: SYNC_ERROR_CODES.OP_TYPE_UNSUPPORTED,
        conflictType: undefined,
        isTimeOperation,
        failures,
      });
    }

    // Structural validation before the transaction (permanent, ledgered).
    const valid = handler.validate(handlerContext);
    if (!valid.ok) {
      return this.rejectPreHandler({
        base,
        op,
        user,
        request,
        handlerContext,
        serverReceivedAt: params.serverReceivedAt,
        clockOffsetMs: params.clockOffsetMs,
        errorCode: valid.code ?? SYNC_ERROR_CODES.OP_PAYLOAD_INVALID,
        conflictType: undefined,
        isTimeOperation,
        failures,
      });
    }

    const outcome = await this.transactions.executeTransaction(
      async (client: PoolClient) =>
        this.runOperationInTransaction({
          client,
          handler,
          handlerContext,
          op,
          user,
          request,
          serverReceivedAt: params.serverReceivedAt,
          clockOffsetMs: params.clockOffsetMs,
        }),
    );

    if (outcome.kind === 'applied') {
      return { ...base, status: 'applied', result: outcome.result ?? undefined };
    }
    if (outcome.kind === 'duplicate') {
      return {
        ...base,
        status: 'duplicate',
        original_status: outcome.originalStatus,
        result: outcome.result ?? undefined,
      };
    }
    if (outcome.kind === 'error') {
      // Not ledgered; the client retries with backoff (rules 4/5). Server-side
      // faults in the operation pipeline are worth surfacing in the panel.
      this.activity.error({
        code: 'SYNC_OP_ERROR',
        message: `Sync operation ${op.op_type} failed retryable (${outcome.code})`,
        userId: user.sub,
        context: {
          opId: op.op_id,
          opType: op.op_type,
          batchId: request.batch_id,
          deviceId: request.device_id,
          deviceSeq: op.device_seq,
          errorCode: outcome.code,
        },
      });
      return { ...base, status: 'error', retryable: true, code: outcome.code };
    }

    // Permanent: register the dependency block for later ops in this batch.
    if (isTimeOperation && failures.timeFailureOpId === null) {
      failures.timeFailureOpId = op.op_id;
    }
    if (op.entity_key) failures.blockedEntityKeys.set(op.entity_key, op.op_id);

    if (outcome.kind === 'conflict') {
      return {
        ...base,
        status: 'conflict',
        code: outcome.code,
        conflict_id: outcome.conflictId ?? undefined,
      };
    }
    return { ...base, status: 'rejected', code: outcome.code };
  }

  /**
   * One operation's transaction: placeholder ledger insert under a savepoint
   * (claims the unique `op_id`, so parallel duplicate submissions race on the
   * constraint), then the domain command, then the final ledger state.
   */
  private async runOperationInTransaction(args: {
    client: PoolClient;
    handler: SyncHandler;
    handlerContext: SyncOperationContext;
    op: SyncOperation;
    user: Pick<AuthenticatedUser, 'sub' | 'role'>;
    request: SyncBatchRequest;
    serverReceivedAt: Date;
    clockOffsetMs: number;
  }): Promise<OpOutcome> {
    const { client, handler, op, user, request, handlerContext } = args;
    const savepoint = 'sp_sync_op';

    // Domain services join this transaction through the shared client.
    handlerContext.handlerContext.transactionClient = client;

    await client.query(`SAVEPOINT ${savepoint}`);

    try {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO sync_ledger
          (user_id, device_id, op_id, batch_id, device_seq, op_type,
           entity_key, payload, client_ts, batch_sent_at, server_received_at,
           effective_ts, clock_offset_ms, status, result, processed_at,
           protocol_version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::timestamptz,
                 $10::timestamptz,$11::timestamptz,$12::timestamptz,$13,
                 'applied','{}'::jsonb,now(),$14)
         RETURNING id`,
        [
          user.sub,
          request.device_id,
          op.op_id,
          request.batch_id,
          op.device_seq,
          op.op_type,
          op.entity_key ?? null,
          JSON.stringify(op.payload),
          handlerContext.clientTs,
          new Date(request.sent_at),
          args.serverReceivedAt,
          handlerContext.effectiveTs,
          args.clockOffsetMs,
          request.protocol_version,
        ],
      );
      const ledgerId = inserted.rows[0].id;

      try {
        const applied = await handler.apply(handlerContext);
        await client.query(
          `UPDATE sync_ledger SET result = $2::jsonb, processed_at = now()
           WHERE id = $1`,
          [ledgerId, JSON.stringify(applied ?? null)],
        );
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return { kind: 'applied', result: applied ?? null };
      } catch (error) {
        // Undo the domain writes and the placeholder row; the surrounding
        // transaction stays usable for the final ledger row.
        await client
          .query(`ROLLBACK TO SAVEPOINT ${savepoint}`)
          .catch(() => undefined);

        const classification = handler.classifyError(error);
        if (classification.retryable) {
          await client.query(`RELEASE SAVEPOINT ${savepoint}`).catch(() => undefined);
          return { kind: 'error', code: classification.code };
        }

        try {
          const rejected = await client.query<{ id: string }>(
            `INSERT INTO sync_ledger
              (user_id, device_id, op_id, batch_id, device_seq, op_type,
               entity_key, payload, client_ts, batch_sent_at,
               server_received_at, effective_ts, clock_offset_ms, status,
               error_code, result, processed_at, protocol_version)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::timestamptz,
                     $10::timestamptz,$11::timestamptz,$12::timestamptz,$13,
                     'rejected',$14,'{}'::jsonb,now(),$15)
             ON CONFLICT (op_id) DO NOTHING
             RETURNING id`,
            [
              user.sub,
              request.device_id,
              op.op_id,
              request.batch_id,
              op.device_seq,
              op.op_type,
              op.entity_key ?? null,
              JSON.stringify(op.payload),
              handlerContext.clientTs,
              new Date(request.sent_at),
              args.serverReceivedAt,
              handlerContext.effectiveTs,
              args.clockOffsetMs,
              classification.code,
              request.protocol_version,
            ],
          );
          const ledgerRowId =
            rejected.rows[0]?.id ??
            (await this.findLedgerRowWithin(client, op.op_id))?.id ??
            null;

          if (classification.conflictType && ledgerRowId) {
            const conflict = await client.query<{ id: string }>(
              `INSERT INTO sync_conflicts
                (sync_ledger_id, user_id, entity_type, entity_id,
                 conflict_type, details)
               VALUES ($1,$2,$3,NULL,$4,$5::jsonb)
               RETURNING id`,
              [
                ledgerRowId,
                user.sub,
                this.entityTypeFor(op),
                classification.conflictType,
                JSON.stringify({
                  op_id: op.op_id,
                  error_code: classification.code,
                  entity_key: op.entity_key ?? null,
                }),
              ],
            );
            await client.query(`RELEASE SAVEPOINT ${savepoint}`).catch(() => undefined);
            return {
              kind: 'conflict',
              code: classification.code,
              conflictId: conflict.rows[0]?.id ?? null,
            };
          }

          await client.query(`RELEASE SAVEPOINT ${savepoint}`).catch(() => undefined);
          return { kind: 'rejected', code: classification.code, conflictId: null };
        } catch {
          // The transaction is unusable (e.g. poisoned by a constraint the
          // savepoint could not unwind): retrying the op is the honest
          // outcome, so report it as a retryable error.
          return { kind: 'error', code: classification.code };
        }
      }
    } catch (error) {
      // Ledger placeholder itself failed outside the handler (connection
      // failure, constraint unrelated to op_id): retryable.
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`).catch(() => undefined);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`).catch(() => undefined);
      return {
        kind: 'error',
        code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID,
      };
    }
  }

  private async findLedgerRowWithin(
    client: PoolClient,
    opId: string,
  ): Promise<{ id: string } | undefined> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM sync_ledger WHERE op_id = $1`,
      [opId],
    );
    return rows[0];
  }

  /**
   * Pre-handler validation rejections (timestamp, seq, unsupported op type,
   * payload): recorded synchronously, marked as dependency-blockers.
   */
  private async rejectPreHandler(params: {
    base: Omit<SyncOperationResult, 'status'>;
    op: SyncOperation;
    user: Pick<AuthenticatedUser, 'sub' | 'role'>;
    request: SyncBatchRequest;
    handlerContext: SyncOperationContext;
    serverReceivedAt: Date;
    clockOffsetMs: number;
    errorCode: string;
    conflictType: string | undefined;
    isTimeOperation: boolean;
    failures: OpFailureState;
  }): Promise<SyncOperationResult> {
    const {
      base,
      op,
      user,
      request,
      handlerContext,
      serverReceivedAt,
      clockOffsetMs,
      errorCode,
      conflictType,
      isTimeOperation,
      failures,
    } = params;

    const conflictIdOrNull = await this.transactions.executeTransaction(
      async (client: PoolClient) => {
        const row = await client.query<{ id: string }>(
          `INSERT INTO sync_ledger
            (user_id, device_id, op_id, batch_id, device_seq, op_type,
             entity_key, payload, client_ts, batch_sent_at,
             server_received_at, effective_ts, clock_offset_ms, status,
             error_code, result, processed_at, protocol_version)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::timestamptz,
                   $10::timestamptz,$11::timestamptz,$12::timestamptz,$13,
                   'rejected',$14,'{}'::jsonb,now(),$15)
           ON CONFLICT (op_id) DO NOTHING
           RETURNING id`,
          [
            user.sub,
            request.device_id,
            op.op_id,
            request.batch_id,
            op.device_seq,
            op.op_type,
            op.entity_key ?? null,
            JSON.stringify(op.payload),
            new Date(op.client_ts),
            new Date(request.sent_at),
            serverReceivedAt,
            handlerContext.effectiveTs,
            clockOffsetMs,
            errorCode,
            request.protocol_version,
          ],
        );

        if (!conflictType) return null;
        if (!row.rows[0]) return null; // parallel duplicate already ledgered

        const conflict = await client.query<{ id: string }>(
          `INSERT INTO sync_conflicts
            (sync_ledger_id, user_id, entity_type, entity_id, conflict_type, details)
           VALUES ($1,$2,$3,NULL,$4,$5::jsonb)
           RETURNING id`,
          [
            row.rows[0].id,
            user.sub,
            this.entityTypeFor(op),
            conflictType,
            JSON.stringify({
              op_id: op.op_id,
              error_code: errorCode,
              entity_key: op.entity_key ?? null,
            }),
          ],
        );
        return conflict.rows[0]?.id ?? null;
      },
    );

    if (isTimeOperation && failures.timeFailureOpId === null) {
      failures.timeFailureOpId = op.op_id;
    }
    if (op.entity_key) failures.blockedEntityKeys.set(op.entity_key, op.op_id);

    return conflictType
      ? {
          ...base,
          status: 'conflict',
          code: errorCode,
          conflict_id: conflictIdOrNull ?? undefined,
        }
      : { ...base, status: 'rejected', code: errorCode };
  }

  private async findLedgerRow(opId: string): Promise<LedgerRow | undefined> {
    const { rows } = await this.pool.query<LedgerRow>(
      `SELECT id, user_id, status, error_code, result
       FROM sync_ledger WHERE op_id = $1`,
      [opId],
    );
    return rows[0];
  }

  private async loadMaxOfflineAgeDays(): Promise<number> {
    const { rows } = await this.pool.query<CompanySettingsRow>(
      `SELECT settings FROM company_settings WHERE ${organizationPredicate()}`,
    );
    const value = rows[0]?.settings?.max_offline_age_days;
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : SYNC_DEFAULT_MAX_OFFLINE_AGE_DAYS;
  }

  /** sync_conflicts.entity_type: the domain prefix of the op type. */
  private entityTypeFor(op: SyncOperation): string {
    return op.op_type.split('.')[0];
  }
}
