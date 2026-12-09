import { Injectable } from '@nestjs/common';
import type {
  SyncErrorClassification,
  SyncHandler,
  SyncOperationContext,
  SyncValidationResult,
} from '../sync.contracts.js';
import { SYNC_CONFLICT_TYPES, SYNC_ERROR_CODES } from '../sync.contracts.js';
import type { TimeTransitionContext } from '../../time/time-transition.contracts.js';
import type { TransitionLocationDto } from '../../time/dto/time.dto.js';
import { TimeService } from '../../time/time.service.js';

/**
 * `time.transition` client-operation payload (ARCHITECTURE.md §7 request
 * example): snake_case protocol fields, normalized to the REST DTO the domain
 * service consumes.
 */
interface TimeTransitionPayload {
  to_state?: string;
  project_id?: string;
  location?: {
    lat?: unknown;
    lng?: unknown;
    accuracy_m?: unknown;
    captured_at?: unknown;
  };
}

const TRANSITION_STATES = new Set(['working', 'driving', 'break', 'stopped']);

/**
 * `time.transition` handler (ARCHITECTURE.md §7): converts the client
 * operation into Task 4's `applyTransition` command. The domain service keeps
 * ownership of validation, geofence evaluation, segments, audit and outbox
 * rows; this handler never duplicates that logic.
 */
@Injectable()
export class TimeTransitionSyncHandler implements SyncHandler {
  readonly opType = 'time.transition' as const;
  readonly availability = { available: true } as const;

  constructor(private readonly time: TimeService) {}

  validate(ctx: SyncOperationContext): SyncValidationResult {
    const payload = ctx.op.payload as TimeTransitionPayload | undefined;

    if (!payload || typeof payload !== 'object') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }

    if (
      typeof payload.to_state !== 'string' ||
      !TRANSITION_STATES.has(payload.to_state)
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }

    if (payload.location !== undefined) {
      const location = payload.location;
      if (
        location === null ||
        typeof location !== 'object' ||
        typeof location.lat !== 'number' ||
        typeof location.lng !== 'number' ||
        typeof location.accuracy_m !== 'number' ||
        typeof location.captured_at !== 'string'
      ) {
        return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
      }
    }

    if (
      payload.project_id !== undefined &&
      typeof payload.project_id !== 'string'
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }

    return { ok: true };
  }

  async apply(ctx: SyncOperationContext): Promise<unknown> {
    const payload = ctx.op.payload as TimeTransitionPayload;
    const location: TransitionLocationDto | undefined = payload.location
      ? {
          lat: payload.location.lat as number,
          lng: payload.location.lng as number,
          accuracyM: payload.location.accuracy_m as number,
          capturedAt: payload.location.captured_at as string,
        }
      : undefined;

    const transitionCtx: TimeTransitionContext = {
      userId: ctx.handlerContext.userId,
      role: ctx.handlerContext.role,
      transactionClient: ctx.handlerContext.transactionClient,
    };

    return this.time.applyTransition(transitionCtx, {
      targetUserId: ctx.handlerContext.userId,
      toState: payload.to_state as 'working' | 'driving' | 'break' | 'stopped',
      projectId: payload.project_id,
      location,
      occurredAt: ctx.effectiveTs,
      // §7 rule 6 + DDS §5: claimed vs effective instant and the ledger op id
      // travel with the command; entries store source='sync'.
      source: 'sync',
      syncOpId: ctx.op.op_id,
      claimedAt: ctx.clientTs,
    });
  }

  classifyError(error: unknown): SyncErrorClassification {
    // Domain services throw NestJS HttpExceptions with the code in the body.
    const response = (error as { response?: { code?: string } })?.response;
    const code =
      (typeof response === 'object' ? response?.code : undefined) ??
      (error as { code?: string })?.code;
    if (code) {
      return {
        retryable: false,
        code,
        conflictType:
          code === 'TIME_INVALID_TRANSITION'
            ? SYNC_CONFLICT_TYPES.TIME_TRANSITION_INVALID
            : code === 'TIME_OUT_OF_ORDER'
              ? SYNC_CONFLICT_TYPES.TIME_OUT_OF_ORDER
              : code === 'TIME_OVERLAP'
                ? SYNC_CONFLICT_TYPES.TIME_OVERLAP
                : undefined,
      };
    }

    return { retryable: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
  }
}
