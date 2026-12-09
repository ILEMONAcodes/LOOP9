import { Injectable } from '@nestjs/common';
import type {
  SyncErrorClassification,
  SyncHandler,
  SyncOperationAvailability,
  SyncOperationType,
  SyncValidationResult,
} from './sync.contracts.js';
import type { SyncOperationContext } from './sync.contracts.js';
import { SYNC_ERROR_CODES } from './sync.contracts.js';

/**
 * Handler slot for op types whose owning module is not implemented yet
 * (Tasks 8/9/10 are Dev3's; Materials has no owner — PRD Q2). Applying such an
 * operation fails retryable `SYNC_HANDLER_NOT_AVAILABLE`: it stays on the
 * device and is retried later, never silently dropped (ARCHITECTURE.md §7,
 * PRD Q2). The handler still validates the op so malformed payloads are
 * permanently rejected instead of parked forever.
 */
@Injectable()
export class UnavailableModuleSyncHandler implements SyncHandler {
  readonly availability: SyncOperationAvailability;

  constructor(
    readonly opType: SyncOperationType,
    readonly reason: string,
  ) {
    this.availability = { available: false, reason };
  }

  validate(ctx: SyncOperationContext): SyncValidationResult {
    // Owner modules define their own payload schemas; until one exists, only
    // reject non-object payloads so queued ops are at least well-formed.
    if (!ctx.op.payload || typeof ctx.op.payload !== 'object') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { ok: true };
  }

  async apply(): Promise<never> {
    throw new UnavailableHandlerError(this.reason);
  }

  classifyError(_error: unknown): SyncErrorClassification {
    return { retryable: true, code: SYNC_ERROR_CODES.HANDLER_NOT_AVAILABLE };
  }
}

export class UnavailableHandlerError extends Error {
  constructor(reason: string) {
    super(`Sync handler not available: ${reason}`);
    this.name = 'UnavailableHandlerError';
  }
}
