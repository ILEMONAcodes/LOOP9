// plan.md decisions 4/11 + T5 — material consumption through the offline sync
// path. Reuses MaterialsService.consume so every inventory safeguard is shared
// bit-for-bit with the API path: stock decrement, version bump,
// MATERIAL_STOCK_CONFLICT, MATERIAL_ITEM_AMBIGUOUS and clientRequestId
// idempotency. The engine passes `clientRequestId = op_id`, so a replay answers
// the originally stored result instead of double-counting stock.
import { Injectable } from '@nestjs/common';
import type {
  SyncErrorClassification,
  SyncHandler,
  SyncOperationContext,
  SyncValidationResult,
} from '../sync.contracts.js';
import { SYNC_ERROR_CODES } from '../sync.contracts.js';
import { MaterialsService } from '../../materials/materials.service.js';
import { extractErrorCode } from './task.status_change.handler.js';

interface MaterialLogCreatePayload {
  material_id?: unknown;
  manual_name?: unknown;
  unit?: unknown;
  quantity?: unknown;
  task_id?: unknown;
  project_id?: unknown;
  note?: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function isPositiveQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.001;
}

@Injectable()
export class MaterialLogCreateSyncHandler implements SyncHandler {
  readonly opType = 'material.log_create' as const;
  readonly availability = { available: true } as const;

  constructor(private readonly materials: MaterialsService) {}

  validate(ctx: SyncOperationContext): SyncValidationResult {
    const payload = ctx.op.payload as MaterialLogCreatePayload | undefined;
    if (!payload || typeof payload !== 'object') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    // Exactly one of material_id (catalog) or manual_name (manual entry).
    if (!!payload.material_id === !!payload.manual_name) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (payload.material_id !== undefined && !isUuid(payload.material_id)) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      payload.manual_name !== undefined &&
      (typeof payload.manual_name !== 'string' || payload.manual_name.length === 0 || payload.manual_name.length > 120)
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (!isPositiveQuantity(payload.quantity)) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      payload.task_id !== undefined &&
      payload.task_id !== null &&
      !isUuid(payload.task_id)
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      payload.project_id !== undefined &&
      payload.project_id !== null &&
      !isUuid(payload.project_id)
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (payload.note !== undefined && typeof payload.note !== 'string') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { ok: true };
  }

  async apply(ctx: SyncOperationContext): Promise<unknown> {
    const payload = ctx.op.payload as MaterialLogCreatePayload;
    const row = await this.materials.consume(
      {
        userId: ctx.handlerContext.userId,
        role: ctx.handlerContext.role,
      },
      {
        quantity: payload.quantity as number,
        ...(payload.material_id !== undefined ? { materialId: payload.material_id as string } : {}),
        ...(payload.manual_name !== undefined ? { manualName: payload.manual_name as string } : {}),
        ...(payload.unit !== undefined ? { unit: payload.unit as string } : {}),
        ...(payload.task_id != null ? { taskId: payload.task_id as string } : {}),
        ...(payload.project_id != null ? { projectId: payload.project_id as string } : {}),
        ...(payload.note !== undefined ? { note: payload.note as string } : {}),
        // Idempotency: op_id → clientRequestId, same rule as leave.request_create.
        clientRequestId: ctx.op.op_id,
      },
    );

    return {
      consumption_id: row.id,
      material_id: row.material_id ?? null,
      quantity: row.quantity,
      created_via_sync: true,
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
