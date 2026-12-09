import type { PoolClient } from 'pg';
import type { RequestContext } from '../../common/context/request-context.storage.js';

/**
 * C6 offline-sync contracts (ARCHITECTURE.md §7). SyncModule is an
 * anti-corruption layer: it validates client *operations*, authorizes them as
 * the current user and calls the same domain services as REST. Client
 * operations are recorded in `sync_ledger` only — they never enter
 * `outbox_events` and no consumer subscribes to them (AC-S5).
 */

/** Protocol N and N−1 are supported (ARCHITECTURE.md §7 rule 7). */
export const SUPPORTED_PROTOCOL_VERSIONS = [1] as const;
export type SyncProtocolVersion = (typeof SUPPORTED_PROTOCOL_VERSIONS)[number];
export type SyncProtocolNegotiation = SyncProtocolVersion;

export const SYNC_PROTOCOL_VERSION = 'v1' as const;

/** Operation types v1 (ARCHITECTURE.md §7). */
export type SyncOperationType =
  | 'time.transition'
  | 'task.status_change'
  | 'task.checklist_toggle'
  | 'leave.request_create'
  | 'leave.request_cancel'
  | 'material.log_create'
  | 'chat.message_send';

/** Handler availability bookkeeping for op types whose owning module does not exist yet. */
export type SyncOperationAvailability =
  | { available: true }
  | { available: false; reason: string };

export interface SyncBatchOperationPayload {
  [key: string]: unknown;
}

export interface SyncOperation {
  op_id: string;
  device_seq: number;
  op_type: SyncOperationType;
  entity_key?: string | null;
  client_ts: string;
  payload: SyncBatchOperationPayload;
}

export interface SyncBatchRequest {
  protocol_version: number;
  device_id: string;
  batch_id: string;
  sent_at: string;
  operations: SyncOperation[];
}

/**
 * Result statuses per ARCHITECTURE.md §7 response: `applied` | `duplicate`
 * (with `original_status`) | `rejected` (code, `retryable: false`) |
 * `conflict` (with `conflict_id`) | `skipped_dependency` (with `depends_on`) |
 * `error` (`retryable: true`).
 */
export type SyncOperationStatus =
  | 'applied'
  | 'duplicate'
  | 'rejected'
  | 'conflict'
  | 'skipped_dependency'
  | 'error';

export interface SyncOperationResult {
  op_id: string;
  device_seq: number;
  op_type: SyncOperationType;
  status: SyncOperationStatus;
  /** Handler-produced domain result; mirrors the stored ledger result on replay. */
  result?: unknown;
  /** Set for `duplicate`: status of the originally processed operation. */
  original_status?: string | null;
  /** Set for `rejected` and `error`: the SYNC_-namespaced error code. */
  code?: string;
  /** Set for `error`: client keeps the op queued and retries (§7 rule 5). */
  retryable?: boolean;
  /** Set for `conflict`: id of the open `sync_conflicts` row. */
  conflict_id?: string;
  /** Set for `skipped_dependency`: `op_id` of the permanently failed operation. */
  depends_on?: string;
}

export interface SyncBatchResponse {
  batch_id: string;
  server_time: string;
  clock_offset_ms: number;
  results: SyncOperationResult[];
}

/** Sync op context: the same shape domain services build a `RequestContext`. */
export interface SyncHandlerContext extends RequestContext {
  /** Bound by the engine just before `apply`; optional during validation. */
  transactionClient?: PoolClient;
}

/**
 * Envelope plus timestamp context for one operation (ARCHITECTURE.md §7 rule 6:
 * `effective_ts = client_ts + clock_offset_ms`, unadjusted when the offset is
 * under 5 s; both claimed and effective times are stored).
 */
export interface SyncOperationContext {
  handlerContext: SyncHandlerContext;
  op: SyncOperation;
  /** Client-claimed timestamp (kept verbatim). */
  clientTs: Date;
  /** `client_ts` skew-corrected into server time. */
  effectiveTs: Date;
  clockOffsetMs: number;
  serverReceivedAt: Date;
  batch: { batchId: string; deviceId: string; sentAt: string };
  protocolVersion: number;
}

export interface SyncValidationResult {
  ok: boolean;
  /** SYNC_-namespaced code when the payload fails structural validation. */
  code?: string;
  /** Validation failures are permanent rejections (§7 rule 4). */
}

/**
 * `SyncHandler` interface (ARCHITECTURE.md §7): implemented by the owning
 * module. `apply` runs inside the per-op transaction (ledger insert, domain
 * command, audit and outbox rows) and returns the domain result.
 */
export interface SyncHandler {
  readonly opType: SyncOperationType;
  readonly availability: SyncOperationAvailability;
  validate(ctx: SyncOperationContext): SyncValidationResult;
  apply(ctx: SyncOperationContext): Promise<unknown>;
  classifyError(error: unknown): SyncErrorClassification;
}

export interface SyncErrorClassification {
  /**
   * Retryable failures (timeouts, deadlock exhaustion, handler unavailable)
   * are not ledgered; permanent failures (validation, forbidden, invalid
   * transition, domain rule) are ledgered `rejected`/`conflict`.
   */
  retryable: boolean;
  code: string;
  /** When set, a `sync_conflicts` row is recorded for the ledger entry. */
  conflictType?: string;
}

/** Handler registry token (per-task deliveries plugin into this map). */
export const SYNC_HANDLER_REGISTRY = Symbol('SYNC_HANDLER_REGISTRY');

export type SyncHandlerMap = ReadonlyMap<SyncOperationType, SyncHandler>;

/* ── Standard SYNC_ error codes (Arch §11 namespaces) ─────────────────── */

export const SYNC_ERROR_CODES = {
  HANDLER_NOT_AVAILABLE: 'SYNC_HANDLER_NOT_AVAILABLE',
  OP_TYPE_UNSUPPORTED: 'SYNC_OP_TYPE_UNSUPPORTED',
  OP_PAYLOAD_INVALID: 'SYNC_OP_PAYLOAD_INVALID',
  OP_OWNER_MISMATCH: 'SYNC_OP_OWNER_MISMATCH',
  SEQ_INVALID: 'SYNC_SEQ_INVALID',
  TIMESTAMP_INVALID: 'SYNC_TIMESTAMP_INVALID',
  PROTOCOL_UNSUPPORTED: 'SYNC_PROTOCOL_UNSUPPORTED',
  BATCH_TOO_LARGE: 'SYNC_BATCH_TOO_LARGE',
  OP_NOT_FOUND: 'SYNC_OP_NOT_FOUND',
} as const;

/* ── Conflict types (ARCHITECTURE.md §7 conflict rules table) ─────────── */

export const SYNC_CONFLICT_TYPES = {
  TIME_TRANSITION_INVALID: 'time_transition_invalid',
  TIME_OUT_OF_ORDER: 'time_out_of_order',
  TIME_OVERLAP: 'time_overlap',
} as const;
