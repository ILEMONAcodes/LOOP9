import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../../database/database.constants.js';
import type {
  SyncErrorClassification,
  SyncHandler,
  SyncOperationContext,
  SyncValidationResult,
} from '../sync.contracts.js';
import { SYNC_ERROR_CODES } from '../sync.contracts.js';
import type { TaskContext } from '../../tasks/tasks.types.js';
import { TasksService } from '../../tasks/tasks.service.js';

interface TaskStatusChangePayload {
  task_id?: unknown;
  to_status?: unknown;
  expected_version?: unknown;
}

const TASK_STATUSES = ['open', 'in_progress', 'done', 'cancelled'];

/**
 * `task.status_change` handler (ARCHITECTURE.md §7 conflict table): calls
 * TasksService.changeStatus via the envelopes' transaction (joined through
 * TransactionService's AsyncLocalStorage), with `via: 'sync'`. Same-target
 * submissions are idempotent accepts; reassignment/cancellation of the task
 * and invalid transitions surface as permanent `rejected` results (no
 * conflict record — resolution is rejection, never silent reorder).
 */
@Injectable()
export class TaskStatusChangeSyncHandler implements SyncHandler {
  readonly opType = 'task.status_change' as const;
  readonly availability = { available: true } as const;

  constructor(
    private readonly tasks: TasksService,
    @Inject(DATABASE_POOL) private readonly pool: Pool,
  ) {}

  validate(ctx: SyncOperationContext): SyncValidationResult {
    const payload = ctx.op.payload as TaskStatusChangePayload | undefined;

    if (!payload || typeof payload !== 'object') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (typeof payload.task_id !== 'string') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      typeof payload.to_status !== 'string' ||
      !TASK_STATUSES.includes(payload.to_status)
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      payload.expected_version !== undefined &&
      typeof payload.expected_version !== 'number'
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { ok: true };
  }

  async apply(ctx: SyncOperationContext): Promise<unknown> {
    const payload = ctx.op.payload as unknown as TaskStatusChangePayload & {
      task_id: string;
      to_status: 'open' | 'in_progress' | 'done' | 'cancelled';
      expected_version?: number;
    };

    // Same-target idempotency accept (§7 conflict table): if the task already
    // sits in the target status, no service call happens at all. Races fall
    // through to changeStatus, which re-locks the row and rejects conflicts.
    const client: Pick<PoolClient, 'query'> =
      ctx.handlerContext.transactionClient ?? this.pool;
    const before = await client.query<{ status: string }>(
      `SELECT status FROM tasks WHERE id = $1`,
      [payload.task_id],
    );
    if (before.rows[0]?.status === payload.to_status) {
      return {
        task_id: payload.task_id,
        status: payload.to_status,
        idempotent_accept: true,
      };
    }

    const taskCtx: TaskContext = {
      userId: ctx.handlerContext.userId,
      role: ctx.handlerContext.role,
      // AC-S5: events emitted by the domain service carry sync provenance.
      source: 'sync',
      causationId: ctx.op.op_id,
    };

    try {
      const task = await this.tasks.changeStatus(taskCtx, {
        taskId: payload.task_id,
        toStatus: payload.to_status,
        expectedVersion: payload.expected_version,
        // Sync provenance recorded in task_events (Task 8 schema).
        via: 'sync',
      });

      return {
        task_id: task.id,
        status: task.status,
        version: task.version,
      };
    } catch (error) {
      // Lost the pre-check/check race: a concurrent caller already applied
      // the same target status inside this transaction. That is exactly the
      // effect the client wanted — accept idempotently (§7 conflict table).
      if (extractErrorCode(error) === 'TASK_ALREADY_IN_STATUS') {
        return {
          task_id: payload.task_id,
          status: payload.to_status,
          idempotent_accept: true,
        };
      }
      throw error;
    }
  }

  classifyError(error: unknown): SyncErrorClassification {
    const code = extractErrorCode(error);
    if (!code) {
      return { retryable: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { retryable: false, code };
  }
}

/** Services throw NestJS HttpExceptions with the domain code in the body. */
export function extractErrorCode(error: unknown): string | undefined {
  const response = (error as { response?: { code?: string } })?.response;
  return (
    (typeof response === 'object' ? response?.code : undefined) ??
    (error as { code?: string }).code
  );
}
