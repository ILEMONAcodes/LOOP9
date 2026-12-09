import { Injectable } from '@nestjs/common';
import type {
  SyncErrorClassification,
  SyncHandler,
  SyncOperationContext,
  SyncValidationResult,
} from '../sync.contracts.js';
import { SYNC_ERROR_CODES } from '../sync.contracts.js';
import type { TaskContext } from '../../tasks/tasks.types.js';
import { TasksService } from '../../tasks/tasks.service.js';
import { extractErrorCode } from './task.status_change.handler.js';

interface TaskChecklistTogglePayload {
  task_id?: unknown;
  item_id?: unknown;
  is_done?: unknown;
}

/**
 * `task.checklist_toggle` handler: TasksService.toggleChecklist already sets
 * the target state idempotently (`is_done = $3` write of the same value is a
 * no-op), satisfying "same-target idempotent accept" (ARCHITECTURE.md §7).
 */
@Injectable()
export class TaskChecklistToggleSyncHandler implements SyncHandler {
  readonly opType = 'task.checklist_toggle' as const;
  readonly availability = { available: true } as const;

  constructor(private readonly tasks: TasksService) {}

  validate(ctx: SyncOperationContext): SyncValidationResult {
    const payload = ctx.op.payload as TaskChecklistTogglePayload | undefined;

    if (!payload || typeof payload !== 'object') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      typeof payload.task_id !== 'string' ||
      typeof payload.item_id !== 'string' ||
      typeof payload.is_done !== 'boolean'
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { ok: true };
  }

  async apply(ctx: SyncOperationContext): Promise<unknown> {
    const payload = ctx.op.payload as unknown as TaskChecklistTogglePayload & {
      task_id: string;
      item_id: string;
      is_done: boolean;
    };

    const taskCtx: TaskContext = {
      userId: ctx.handlerContext.userId,
      role: ctx.handlerContext.role,
      // AC-S5: events emitted by the domain service carry sync provenance.
      source: 'sync',
      causationId: ctx.op.op_id,
    };

    const item = await this.tasks.toggleChecklist(taskCtx, {
      taskId: payload.task_id,
      itemId: payload.item_id,
      isDone: payload.is_done,
      via: 'sync',
    });

    return {
      item_id: item.id,
      task_id: item.task_id,
      is_done: item.is_done,
      done_at: item.done_at,
    };
  }

  classifyError(error: unknown): SyncErrorClassification {
    const code = extractErrorCode(error);
    if (!code) {
      return { retryable: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { retryable: false, code };
  }
}
