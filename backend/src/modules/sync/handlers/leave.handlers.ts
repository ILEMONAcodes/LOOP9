import { Injectable } from '@nestjs/common';
import type {
  SyncErrorClassification,
  SyncHandler,
  SyncOperationContext,
  SyncValidationResult,
} from '../sync.contracts.js';
import { SYNC_ERROR_CODES } from '../sync.contracts.js';
import type { CreateLeaveRequestDto } from '../../leave/dto/create-leave-request.dto.js';
import type { DayPart, LeaveContext, LeaveType } from '../../leave/leave.types.js';
import { LeaveService } from '../../leave/leave.service.js';
import { extractErrorCode } from './task.status_change.handler.js';

interface LeaveRequestCreatePayload {
  type?: unknown;
  start_date?: unknown;
  end_date?: unknown;
  first_day_part?: unknown;
  last_day_part?: unknown;
  reason?: unknown;
}

interface LeaveRequestCancelPayload {
  request_id?: unknown;
}

const LEAVE_TYPES = ['vacation', 'overtime_compensation', 'sick'];
const DAY_PARTS = ['full', 'am', 'pm'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && DATE_RE.test(value);
}

/**
 * `leave.request_create` handler (ARCHITECTURE.md §7 conflict table):
 * LeaveService.createRequest already keys its offline idempotency on
 * `client_request_id = op_id` — overlapping allocations reject
 * `LEAVE_OVERLAP` and duplicates replay the stored result, so duplicate
 * submissions never double-book.
 */
@Injectable()
export class LeaveRequestCreateSyncHandler implements SyncHandler {
  readonly opType = 'leave.request_create' as const;
  readonly availability = { available: true } as const;

  constructor(private readonly leave: LeaveService) {}

  validate(ctx: SyncOperationContext): SyncValidationResult {
    const payload = ctx.op.payload as LeaveRequestCreatePayload | undefined;

    if (!payload || typeof payload !== 'object') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      typeof payload.type !== 'string' ||
      !LEAVE_TYPES.includes(payload.type)
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      !isIsoDate(payload.start_date) ||
      !isIsoDate(payload.end_date) ||
      typeof payload.first_day_part !== 'string' ||
      !DAY_PARTS.includes(payload.first_day_part) ||
      typeof payload.last_day_part !== 'string' ||
      !DAY_PARTS.includes(payload.last_day_part)
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      payload.reason !== undefined &&
      typeof payload.reason !== 'string'
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { ok: true };
  }

  async apply(ctx: SyncOperationContext): Promise<unknown> {
    const payload = ctx.op.payload as unknown as LeaveRequestCreatePayload & {
      type: LeaveType;
      start_date: string;
      end_date: string;
      first_day_part: DayPart;
      last_day_part: DayPart;
      reason?: string;
    };

    const leaveCtx: LeaveContext = {
      userId: ctx.handlerContext.userId,
      role: ctx.handlerContext.role,
      // AC-S5: events emitted by the domain service carry sync provenance.
      source: 'sync',
      causationId: ctx.op.op_id,
    };

    const dto: CreateLeaveRequestDto = {
      type: payload.type,
      startDate: payload.start_date,
      endDate: payload.end_date,
      firstDayPart: payload.first_day_part,
      lastDayPart: payload.last_day_part,
      ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
      // §7 conflict rule: leave.request_create is idempotent by
      // client_request_id = op_id.
      clientRequestId: ctx.op.op_id,
    };

    const request = await this.leave.createRequest(leaveCtx, dto);

    return {
      request_id: request.id,
      status: request.status,
      days_requested: request.days_requested,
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

/**
 * `leave.request_cancel` handler: the device passes the server-assigned
 * request id captured from the create result. LeaveService enforces the
 * pending-only rule for technicians (`LEAVE_NOT_CANCELLABLE`) and is
 * idempotent on already-cancelled requests.
 */
@Injectable()
export class LeaveRequestCancelSyncHandler implements SyncHandler {
  readonly opType = 'leave.request_cancel' as const;
  readonly availability = { available: true } as const;

  constructor(private readonly leave: LeaveService) {}

  validatedRequestId(ctx: SyncOperationContext): string | undefined {
    const payload = ctx.op.payload as LeaveRequestCancelPayload | undefined;
    if (payload && typeof payload === 'object') {
      if (typeof payload.request_id === 'string' && UUID_RE.test(payload.request_id)) {
        return payload.request_id;
      }
      // entity_key fallback: "leave:<uuid>" is also accepted so a device can
      // correlate the cancel with the create's entity_key.
      const key = ctx.op.entity_key;
      if (
        (!payload.request_id || payload.request_id === '') &&
        typeof key === 'string' &&
        key.startsWith('leave:')
      ) {
        const id = key.slice('leave:'.length);
        if (UUID_RE.test(id)) return id;
      }
    }
    return undefined;
  }

  validate(ctx: SyncOperationContext): SyncValidationResult {
    if (!this.validatedRequestId(ctx)) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { ok: true };
  }

  async apply(ctx: SyncOperationContext): Promise<unknown> {
    const requestId = this.validatedRequestId(ctx)!;

    const leaveCtx: LeaveContext = {
      userId: ctx.handlerContext.userId,
      role: ctx.handlerContext.role,
      // AC-S5: events emitted by the domain service carry sync provenance.
      source: 'sync',
      causationId: ctx.op.op_id,
    };

    const request = await this.leave.cancelRequest(leaveCtx, requestId);

    return {
      request_id: request.id,
      status: request.status,
      cancelled_via_sync: true,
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
