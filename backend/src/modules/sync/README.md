# SyncModule — Offline Batch Sync (Task 7)

Anti-corruption layer between the offline mobile client and the domain
services. Authoritative spec: `ARCHITECTURE.md` §7 (behaviour), `DDS.md` §6
(tables), `PRD.md` AC-S1–S5.

## What lives here

| File | Purpose |
|---|---|
| `sync.contracts.ts` | C6 protocol types, `SyncHandler` interface, result/error/conflict vocab |
| `sync.timestamps.ts` | Pure clock-offset/effective-timestamp math (unit-testable) |
| `dto/sync.dto.ts` | Envelope validation |
| `sync.engine.ts` | Sequential per-op processing, ledger idempotency, dependency skipping, conflicts |
| `sync.handler-registry.ts` | `UnavailableModuleSyncHandler` slot for pending owner modules |
| `handlers/time.transition.handler.ts` | `time.transition` → Task 4 `TimeService.applyTransition` |
| `handlers/task.status_change.handler.ts` | `task.status_change` → Task 8 `TasksService.changeStatus` (same-target idempotent accept) |
| `handlers/task.checklist_toggle.handler.ts` | `task.checklist_toggle` → Task 8 `TasksService.toggleChecklist` |
| `handlers/leave.handlers.ts` | `leave.request_create` / `leave.request_cancel` → Task 9 `LeaveService` (idempotent by `client_request_id = op_id`) |
| `handlers/chat.message_send.handler.ts` | `chat.message_send` → Task 10 `ChatService.sendMessage` (dedupe by `client_message_id`) |
| `sync.controller.ts` | `POST /sync/batch`, `GET /sync/ops/:op_id`, `GET /sync/conflicts`, `POST /sync/conflicts/:id/resolve` |
| `sync.service.ts` | Reconciliation endpoints |
| `sync.scrub.service.ts` | `sync-scrub` cron (payload scrub after 30 days, `op_id` ≥ 1 year) |
| `sync.openapi.json` | Published contract for the mobile team (C6) |
| `fixtures/*.json` | Sample batches and clock-skew fixtures |
| `../../../migrations/20261016000300_sync_tables.js` | `sync_ledger`, `sync_conflicts` |

## Semantics implemented (ARCHITECTURE.md §7)

- **Ordering** — sequential `device_seq` order; duplicates `SYNC_SEQ_INVALID`.
- **Idempotency** — `sync_ledger.op_id` unique; replay answers `duplicate`
  with the stored `original_status`; `op_id` for another user ⇒
  `SYNC_OP_OWNER_MISMATCH`. Parallel duplicate submissions contend on the
  unique constraint inside the per-op transaction (AC-S1).
- **Per-op transaction** — placeholder ledger insert under a savepoint, then
  the domain command, audit and outbox rows; permanent failure rolls back to
  the savepoint and rewrites the row `rejected`/`conflict`. No batch
  atomicity; a crash mid-batch leaves earlier ops committed and the resend
  yields duplicates (AC-S3).
- **Dependency skipping** — after a permanent failure, later ops on the same
  `entity_key` and all later `time.*` ops of the user return
  `skipped_dependency` (`depends_on`), unrecorded, retried later (AC-S2).
- **Timestamps** — `clock_offset_ms = server_received_at − sent_at`;
  `effective_ts = client_ts + offset` unless `|offset| < 5 s`; claimed and
  effective instants both stored; > 2 min future or older than
  `max_offline_age_days` (settings key, default 14) ⇒ `SYNC_TIMESTAMP_INVALID`
  (AC-S4).
- **Conflicts** — `TIME_INVALID_TRANSITION`, `TIME_OUT_OF_ORDER`,
  `TIME_OVERLAP` rejections create `sync_conflicts` rows (manager resolves).
  No global last-write-wins.
- **Events** — domain events from sync ops are emitted by the owning services
  with `source='sync'` and `causation_id=op_id` (handlers pass provenance
  through the owning services' `TaskContext`/`LeaveContext`/chat `opts`);
  the client operation itself is never published (AC-S5).
- **Transaction integration** — Handlers run inside the engine's per-op
  transaction. Services built on task 1's `TransactionService` (time, tasks,
  leave) join that transaction through its `AsyncLocalStorage`; the Chat
  service commits its own transaction (Task 10 plumbing), which the ledger
  compensates via duplicate replay on resend.
- **Protocol versioning** — v1 accepted; others ⇒ `409
  SYNC_PROTOCOL_UNSUPPORTED`. Unknown op types ⇒ permanent
  `SYNC_OP_TYPE_UNSUPPORTED`.
- **Limits** — ≤ 100 ops, ≤ 1 MB (`413 SYNC_BATCH_TOO_LARGE`).

## Handler availability

| op_type | Status |
|---|---|
| `time.transition` | **live** (Task 4 `TimeService.applyTransition`) |
| `task.status_change`, `task.checklist_toggle` | **live** (Task 8 `TasksService`) |
| `leave.request_create`, `leave.request_cancel` | **live** (Task 9 `LeaveService`) |
| `chat.message_send` | **live** (Task 10 `ChatService.sendMessage`) |
| `material.log_create` | slot → `SYNC_HANDLER_NOT_AVAILABLE` (Materials owner open, PRD Q2) |

Unavailable handlers keep the op on the device (retryable `error`), never
drop it. To integrate an owner module: implement `SyncHandler`, add it in
`sync.module.ts::buildHandlerMap`, and delete its pending slot.

## Known gaps (reported, do not fake)

- Rate limiting `30/min/device` needs a throttling provider (@nestjs/throttler
  is not a dependency yet).
- `sync-scrub` runs as an in-process interval, not a worker-process cron
  (worker split is an Phase-1 deployment concern [R]).
- Out-of-order `effective_ts` detection (`TIME_OUT_OF_ORDER`, "older than
  latest segment") is implemented for duration/ordering inside
  `TimeService` only where it already exists; a dedicated old-vs-latest
  segment check for sync ops is a Task 4 follow-up.
