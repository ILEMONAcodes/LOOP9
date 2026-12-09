# Counted Tech — Backend Architecture

Fixed stack: Node.js, NestJS, TypeScript · PostgreSQL 16 + PostGIS (authoritative state) · Redis + BullMQ · Socket.IO · `expo-server-sdk` · prefix `/api/v1`. No other broker (no Kafka/RabbitMQ/NATS). **Single-tenant.** Everything else is a recommendation **[R]**.
Requirements: `PRD.md` · Tables: `DDS.md` · Schedule and tests: `IMPLEMENTATION_PLAN.md`. Planning document only; nothing here has been built or verified.

---

## 1. Principles

1. **Event-driven modular monolith.** Modules change state through commands handled synchronously in one DB transaction; reactions happen through domain events delivered asynchronously.
2. **Not everything is async.** Validation, authorization, the state change, audit, outbox insertion and the HTTP/ack response are synchronous. Notifications, exports, purges, projections and cross-module reactions are asynchronous.
3. **PostgreSQL is the source of truth.** Redis holds queue/retry/cache state only and is reconstructible.
4. **One domain service per behaviour.** REST and offline sync call the same service (e.g. `TimeService.applyTransition`), differing in `source` and `effective_at`.
5. **At-least-once delivery, idempotent consumers.** Never assume exactly-once or global ordering.
6. **Single-tenant [DEC].** No tenant context, scoping, middleware or RLS. Authentication, RBAC, ownership, membership and audit stay.

## 2. Modules and ownership

| Module | Task / Owner | Responsibility | Produces events |
|---|---|---|---|
| `CoreModule` | 1 / Dev1 | Config, DB, migrations, logger, request context (user, correlation id), error filter, `ClockService`, `TransactionService`, **`OutboxService.append()`**, event envelope types | — |
| `AuthModule`, `AuditModule` | 2 / Dev1 | Login, tokens, guards, RBAC, `PolicyService`, `AuditService.record()` | — (audit is synchronous) |
| `AdminModule` | 3 / Dev1 | Users, clients, projects, vehicles, cost rates, settings, group-room facade | `employee.*` |
| `TimeModule` | 4 / Dev1 | Shifts, segments, state machine, corrections, summaries, presence query | `time.*` |
| `ExportModule` | 5 / Dev2 | Export jobs, DATEV adapters, PDF, CSV, timesheet workflow | `export.*`, `timesheet.finalized` |
| `GeoModule` | 6 / Dev2 | `GeofenceService.evaluate/record`, purge | `geofence.verified` |
| `SyncModule` | 7 / Dev2 | `/sync/batch`, ledger, handler registry, conflicts (anti-corruption layer for the mobile client) | — (handlers call domain services, which emit) |
| `TasksModule` | 8 / Dev3 | Tasks, checklists, status machine | `task.*` |
| `LeaveModule` | 9 / Dev3 | Requests, allocations, approval, ledger | `leave.*` |
| `ChatModule`, `MediaModule` | 10 / Dev3 | REST + `ChatGateway`, rooms, messages, read state, uploads | `chat.*` |
| `EventsModule` + `NotificationsModule` | 11 / Dev3 | Outbox publisher, consumer framework, inbox, retries, DLQ, replay; devices, notification policy, Expo dispatch, receipts | `notification.requested` |
| `MaterialsModule` | **OPEN — unassigned** | Catalog, logs, stock, invoice lines | `material.logged` (owner open) |

Boundary rules: modules interact through exported service interfaces and events; no direct reads of another module's tables except documented read contracts (§8.5). Event definitions are owned by the producing module's owner.

```mermaid
flowchart LR
  C[Mobile / Web] -->|REST, /sync/batch, Socket.IO| API
  subgraph API[NestJS monolith]
    CMD[Command handlers\nsync tx: state + audit + outbox]
    GW[ChatGateway]
  end
  CMD --> PG[(PostgreSQL + PostGIS\nstate + outbox + inbox)]
  PG --> PUB[Outbox publisher worker]
  PUB --> RQ[(Redis / BullMQ\none queue per consumer)]
  RQ --> CON[Consumers: notifications, presence, exports, socket-disconnect ...]
  CON --> PG
  CON --> EXPO[Expo Push -> FCM/APNs]
  GW <--> R[(Redis adapter)]
  CON --> S3[(S3 EU)]
```

Workers run from the same codebase as a separate `worker` process [R].

## 3. Synchronous vs asynchronous map

| Behaviour | Mode | Notes |
|---|---|---|
| Auth, authorization, validation | Sync | |
| Time transition incl. geofence evaluation and persistence | Sync, one tx | Response returns new state |
| Audit write | Sync, same tx | |
| Outbox row insert | Sync, same tx | The only "publish" inside a request |
| Sync batch processing | Sync per operation | Ack per operation in the response |
| Chat message persist + ack + `message:new` broadcast | Sync persist/ack; broadcast post-commit, **best effort** | Clients recover via `room:sync` by `seq`; broadcast needs no outbox |
| Chat read-state update + `message:read` broadcast | Sync persist; broadcast best effort | |
| Push notification creation and dispatch | Async | Triggered by domain events |
| Presence update to managers | Async | Consumer recomputes from DB (§4.7) |
| Export generation, timesheet PDFs | Async | Job row + outbox in request, worker generates |
| Geofence/sync/outbox/media purges, shift watchdog | Async cron | |
| Session revocation on deactivation | Sync (DB + Redis revocation set) | Followed by async cleanup event |

## 4. Event architecture

### 4.1 Vocabulary
- **Command** — a request to do something; may be rejected. Examples: `StartShift`/transition, `RequestLeave`, `SendMessage`, `RequestExport`. Handled synchronously by one owning service. Not published.
- **Domain event** — an immutable fact that already happened and committed (`time.shift.started`). Named past tense, `<aggregate>.<noun…>.<verb>`. Written to the outbox in the same transaction as the change.
- **Application/integration event** — an event used to trigger processing across modules or infrastructure, not a business fact of an aggregate (`notification.requested`, `export.requested`). Also flows through the outbox when reliability is needed.
- **Client operation** — a mobile sync item (`time.transition`, …). Belongs to the sync protocol only (§7). It is **never** published as an event and is not equivalent to one.

### 4.2 Envelope (JSON, stored in `outbox_events`, carried as the BullMQ job data)
```json
{
  "event_id": "uuid-v7",
  "event_type": "time.state.changed",
  "event_version": 1,
  "occurred_at": "2026-03-02T07:15:30.120Z",
  "aggregate": { "type": "work_shift", "id": "uuid", "seq": 7 },
  "actor": { "id": "uuid|null", "role": "technician|manager|owner|system", "source": "api|sync|job|system" },
  "correlation_id": "uuid",
  "causation_id": "uuid|null",
  "payload": { }
}
```
`causation_id` = the command's request id, the sync `op_id`, or the parent event's `event_id`. `correlation_id` = originating request/batch, propagated through jobs and logs. Payload carries ids and non-sensitive facts only (no coordinates, message bodies, tokens). Versioning: additive changes keep `event_version`; breaking changes add a new version and the consumer registry lists the versions it accepts.

### 4.3 Transactional outbox and publisher
1. Producer inside its transaction: `OutboxService.append(tx, event)` — same transaction as the state change and audit row.
2. `outbox-publisher` worker (Task 11): loop every ~1 s (or `LISTEN/NOTIFY` wake-up): claim up to N unpublished rows with `FOR UPDATE SKIP LOCKED`, for each subscribed consumer add a BullMQ job to that consumer's queue with `jobId = <event_id>` (BullMQ ignores duplicate ids while the job exists), then set `published_at`. Failure ⇒ `publish_attempts++`, `last_error`, retry with backoff.
3. A crash between enqueue and `published_at` re-publishes: duplicates are possible, loss is not. The consumer inbox absorbs duplicates.
4. Subscriptions are an in-code registry `{eventType, versions, consumerName, queue, concurrency}`; unsubscribed events are simply marked published.
5. Outbox lag (age of oldest unpublished row) is a primary alert.

### 4.4 Consumers (idempotent)
Every consumer extends a base handler:
```
process(job):
  BEGIN
    INSERT consumed_events(consumer, event_id)  -- unique violation => COMMIT-less skip, ack
    apply effects (DB writes, new outbox rows)
  COMMIT
  then post-commit side effects that are themselves idempotent (enqueue push, emit socket)
```
Effects that leave the database (Expo call, S3 write, socket emit) must be idempotent by key (`dedupe_key`, deterministic object key, state-recompute) or protected by a status row (`push_deliveries`) so redelivery is harmless. Consumers fetch authoritative state from PostgreSQL when they act and never trust event payload alone for decisions that could be stale.

### 4.5 Retries and dead letters
- Per-queue BullMQ options: attempts 5, exponential backoff 30 s base [R]; exports 3 attempts (1 min); push per §8.4.
- Classification: *transient* (timeouts, Expo 5xx, Redis, deadlock) ⇒ retry; *permanent* (validation, missing entity, `InvalidCredentials`) ⇒ fail immediately.
- After the last attempt, a `failed` listener inserts `dead_letter_events` and the job moves to BullMQ's failed set (kept 14 days). A DLQ entry never blocks other events.
- Replay: `POST /ops/dead-letters/:id/replay` (owner, audited) re-enqueues the original event to the one consumer; `consumed_events` makes this safe. `discard` is also audited. Alert on DLQ growth.

### 4.6 Ordering guarantees (only where required)
No global ordering is promised; BullMQ retries and concurrency reorder jobs. The design removes the need rather than imposing it:

| Need | Mechanism |
|---|---|
| Time state per user | `aggregate.seq` = `work_shifts.version`; consumers that care compare `seq` or recompute from DB |
| Presence | Consumer ignores payload state and **recomputes** the user's presence from DB, so any order converges (AC-V5) |
| Chat message order | DB `seq` per room assigned in the send transaction; clients order by `seq`, not delivery |
| Chat read state | Monotonic `GREATEST`; replay/reorder safe |
| Leave, tasks | Row `version` / status checks at consumer time; consumers read current state |
| Notifications | Order-insensitive; dedupe by `(user_id, dedupe_key)` |
| Outbox claim | `ORDER BY created_at`; commit order may differ, not relied upon |
Where a consumer must apply deltas in sequence, it uses `concurrency: 1` and drops events with `seq <=` its stored high-water mark (none required in the MVP set).

### 4.7 Observability and correlation
`correlation_id` and `event_id` appear in every log line, job, audit row and notification `data.correlation_id`. Metrics: outbox lag/unpublished count, publish attempts, per-queue depth/active/failed/oldest-waiting, consumer duration, duplicate-skip count (inbox hits), DLQ open count, replay count. Alerts: outbox lag > 60 s, DLQ growth, failed-job rate.

## 5. Event catalog (v1)

Owner follows the producing module. "Cons." lists consumers; all are idempotent via the inbox.

| Event | Kind | Producer (owner) | Aggregate | Consumers |
|---|---|---|---|---|
| `employee.created` | domain | Admin (Dev1) | user | notifications (invitation mail trigger; `[R]` if mail added) |
| `employee.deactivated` | domain | Admin (Dev1) | user | notifications (invalidate devices), chat gateway (disconnect sockets) |
| `time.shift.started` | domain | Time (Dev1) | work_shift | presence broadcaster |
| `time.state.changed` | domain | Time (Dev1) | work_shift (seq) | presence broadcaster |
| `time.shift.stopped` | domain | Time (Dev1) | work_shift | presence broadcaster, exports (none directly) |
| `time.entry.corrected` | domain | Time (Dev1) | time_entry | notifications (`time.corrected`) |
| `time.shift.flagged` | domain | Time watchdog (Dev1) | work_shift | notifications (managers) |
| `geofence.verified` | domain | Geo (Dev2) | time_entry | none in MVP (audit-style fact; presence uses the flag) |
| `task.created` / `task.assigned` / `task.status.changed` | domain | Tasks (Dev3) | task | notifications |
| `leave.requested` / `leave.approved` / `leave.rejected` / `leave.cancelled` | domain | Leave (Dev3) | leave_request | notifications; presence broadcaster (`on_leave`) |
| `chat.message.created` | domain | Chat (Dev3) | chat_message | notifications (members not connected) |
| `chat.member.added` / `chat.member.removed` | domain | Chat (Dev3) | chat_room | gateway (join/leave socket rooms) |
| `export.requested` | application | Export (Dev2) | export_job | export worker |
| `export.completed` / `export.failed` | domain | Export (Dev2) | export_job | notifications (`export.ready`) |
| `timesheet.finalized` | domain | Export (Dev2) | timesheet | none in MVP |
| `notification.requested` | application | Notifications policy (Dev3) | notification | push dispatcher |
| `material.logged` | domain | **Materials — owner OPEN** | material_log | none defined until the owner is decided |

Emitted in the same transaction as the change, always with `source` set. Events caused by a sync operation use `source='sync'`, `causation_id = op_id`.

## 6. Time tracking and geofencing (Tasks 4, 6)

### 6.1 State machine
States: `idle` (no open shift), `working`, `driving`, `break`, `stopped` (terminal for that shift).

| From → To | Segment effect | Action label (location permitted?) |
|---|---|---|
| idle/stopped → working | **create shift**, open `work` segment | `clock_in` (**yes**, if `project_id` given) |
| working → driving | close `work`, open `travel` (`project_id` = destination, required) | `site_departure` (yes, evaluated against the project being left) |
| driving → working | close `travel`, open `work` (`project_id` required) | `site_arrival` (**yes**) |
| working/driving → break | close current, open `break` | none (**no**) |
| break → working | close `break`, open `work` (last work project unless given) | none (**no**) |
| any open state → stopped | close current, end shift | `clock_out` (yes, against the closing segment's project) |
| anything else | — | `409 TIME_INVALID_TRANSITION` with `allowed_targets` |

Assumptions [ASM]: `break → driving` not allowed; a new start after `stopped` is a new shift row; project-less general work may start the day.

### 6.2 Initial clock-in (corrected flow)
There is no precondition "shift already open" for the first clock-in. The permission to carry a location is a property of the **transition action** (table above), evaluated by `TimeService`, not of existing state. `TimeService.applyTransition(ctx, cmd)` runs one transaction:

1. Acquire `pg_advisory_xact_lock(hash(user_id))`; load open shift `FOR UPDATE` if any.
2. Validate command (role/ownership, duplicate `client_event_id`, allowed transition from current state; derive `action`).
3. If a location is present and the action does not permit one ⇒ `422 GEO_LOCATION_NOT_PERMITTED`, rollback, nothing stored. If the action permits one but no usable project exists ⇒ `422 GEO_PROJECT_REQUIRED`.
4. `GeofenceService.evaluate(input)` — read-only: loads project geometry, applies thresholds, returns outcome (no write, no shift needed).
5. Establish state: insert shift (if start) and segment(s); set `is_verified_onsite = (outcome === 'inside')`; bump `work_shifts.version`.
6. `GeofenceService.record(tx, evaluation, timeEntryId)` — inserts `geofence_verifications` for the entry (also when `no_location` for a project clock-in).
7. Audit row; outbox rows `time.shift.started` (if new) and `time.state.changed` (and `geofence.verified`).
8. Commit; return the new state and verification outcome. Any failure rolls back all of it (AC-G5).

```ts
interface GeofenceEvaluateInput {
  userId: string; projectId: string;
  action: 'clock_in'|'site_arrival'|'site_departure'|'clock_out';
  location?: { lat: number; lng: number; accuracyM: number; capturedAt: string };
  effectiveAt: string;
}
interface GeofenceEvaluation {
  outcome: 'inside'|'outside'|'inconclusive_low_accuracy'|'inconclusive_boundary'|'stale_location'|'no_location';
  verified: boolean; distanceM?: number; radiusM: number; thresholds: object;
}
```
**Algorithm** (defaults configurable): validate lat/lng and accuracy > 0; no location ⇒ `no_location`; `|effectiveAt − capturedAt| > 120 s` ⇒ `stale_location`; `accuracy > 100 m` ⇒ `inconclusive_low_accuracy`; `d = ST_Distance(project.location, ST_SetSRID(ST_MakePoint(lng,lat),4326)::geography)`; `d + accuracy ≤ radius` ⇒ `inside`; `d − accuracy > radius` ⇒ `outside`; else `inconclusive_boundary`. Only `inside` verifies; others never block (BR-G1).

### 6.3 Other semantics
- Timestamps via `ClockService`; sync uses `effective_ts` (§7). Duration set at segment close; open segments computed at read time.
- Same `client_event_id` ⇒ stored result; same target state without id ⇒ `409 TIME_ALREADY_IN_STATE`. Out-of-order `effective_ts` ⇒ `TIME_OUT_OF_ORDER` (sync: conflict, `needs_review`).
- `shift-watchdog` flags shifts open > `max_shift_hours` (default 16): `needs_review`, event `time.shift.flagged`; never auto-stops. Manager closes via correction.
- Corrections (`adjust_times`, `void`, `insert_segment`): one transaction, supersede originals, validate no overlap, `time_corrections` + audit + `time.entry.corrected`.
- Presence (derived, no stored read model): `on_site_verified` (open `work` and verified), `driving`, `on_leave` (approved leave allocation covering company-local today or now-half, no open shift), else `off_duty`; API returns `{state, verified, radar_category}`.
- **Presence broadcaster** (consumer of `time.*` and `leave.*`): on any delivery, recompute that user's presence from DB and emit `presence:update` to the managers room. Order and duplicates are irrelevant.
- Privacy: no endpoint accepts standalone location; no endpoint lists coordinates across users or time; verification detail readable by owner/manager, each read audited (`geo.verification_viewed`); `geo-purge` daily.
- Offline: location captured on device at action time with `captured_at`; verified against the project's current geometry at `effective_ts`; stale ⇒ `stale_location`, never retro-verified.

## 7. Offline sync (Task 7) — separate from internal events

**Role.** `SyncModule` is an anti-corruption layer. It validates client *operations*, authorizes them as the current user, then calls the same domain services as REST. Those services create authoritative state and emit normal domain events. Client operations are recorded in `sync_ledger` only; they never enter `outbox_events` and no consumer subscribes to them.

**Delivery model**: at-least-once from client; idempotent processing by `op_id`; exactly-once business effects.

**Request** `POST /api/v1/sync/batch`
```json
{ "protocol_version": 1, "device_id": "uuid", "batch_id": "uuid", "sent_at": "…Z",
  "operations": [ { "op_id": "uuid-v7", "device_seq": 1041, "op_type": "time.transition",
    "entity_key": "shift:local-7c1", "client_ts": "…Z",
    "payload": { "to_state": "working", "project_id": "uuid",
                 "location": { "lat": 48.1, "lng": 11.5, "accuracy_m": 18, "captured_at": "…Z" } } } ] }
```
Limits ≤ 100 operations, ≤ 1 MB (`413 SYNC_BATCH_TOO_LARGE`). Authenticated with the normal bearer token; each operation is authorized as the token's user; operations referencing another user's data are rejected `FORBIDDEN`.

**Operation types v1**: `time.transition`, `task.status_change`, `task.checklist_toggle`, `leave.request_create`, `leave.request_cancel`, `material.log_create` (**handler slot only; handler unavailable until Materials is owned — returns retryable `SYNC_HANDLER_NOT_AVAILABLE`, op stays on the device, not dropped**), `chat.message_send`. Each handler (`SyncHandler`: `validate`, `apply(ctx, effective_ts)`, `classifyError`) is implemented by the owning module.

**Response 200** (valid envelope): `{ batch_id, server_time, clock_offset_ms, results[] }` with per-operation `status`: `applied` | `duplicate` (+`original_status`) | `rejected` (+code, `retryable:false`) | `conflict` (+`conflict_id`) | `skipped_dependency` (+`depends_on`) | `error` (`retryable:true`). Envelope errors: 400, 401, 409 `SYNC_PROTOCOL_UNSUPPORTED`, 413, 429.

**Rules**
1. Process sequentially in `device_seq` order; duplicate seq ⇒ `SYNC_SEQ_INVALID`.
2. **Transaction = one operation**: `INSERT sync_ledger` (unique ⇒ `duplicate` with stored result) + domain command + audit + outbox rows. No batch atomicity.
3. Permanent failure of an operation ⇒ later operations on the same `entity_key` (and later time operations of the same user) get `skipped_dependency`, unrecorded, retried later. Independent entities continue.
4. Retryable failures (timeouts, deadlock exhaustion, handler unavailable) are not ledgered. Permanent failures (validation, forbidden, invalid transition, domain rule) are ledgered `rejected`/`conflict`.
5. Client queue: delete on `applied`/`duplicate`/`rejected`/`conflict` (rejected/conflict to a "needs attention" list ≥ 7 days); keep on `error`/`skipped_dependency` with exponential backoff + jitter (5 s → 15 min); resend an identical batch if the response was lost.
6. `clock_offset_ms = server_received_at − sent_at`; `effective_ts = client_ts + offset` (no adjustment if `|offset| < 5 s`); reject `SYNC_TIMESTAMP_INVALID` if > 2 min in the future or older than `max_offline_age` (14 days). Claimed and effective times are both stored.
7. Protocol N and N−1 supported; unknown `op_type` ⇒ `SYNC_OP_TYPE_UNSUPPORTED` (permanent).

**Conflict rules per domain (no global last-write-wins)**

| Operation | Detection | Resolution |
|---|---|---|
| `time.transition` | invalid for state at `effective_ts`; overlaps correction; older than latest segment | Reject + conflict record; manager corrects. Never silently reorder |
| `task.status_change` | reassigned/cancelled; invalid transition | Reject; same-target idempotent accept |
| `task.checklist_toggle` | already in target state | Idempotent set; latest `effective_ts` per item wins |
| `leave.request_create` | overlap (allocation exclusion), insufficient balance | Reject with code; idempotent by `client_request_id = op_id` |
| `leave.request_cancel` | already decided | Only if pending; else `LEAVE_NOT_CANCELLABLE` |
| `material.log_create` | item removed, stock | Accept as fact + flag; reject if item unknown (once Materials is owned) |
| `chat.message_send` | membership removed | `CHAT_NOT_MEMBER`; else dedupe by `client_message_id` |

Recovery: crash after commit before response ⇒ resend yields `duplicate`. `GET /sync/ops/:op_id` (own) and `GET /sync/conflicts` (manager) support reconciliation. Domain events produced from a sync operation are indistinguishable from online ones except `source='sync'` and `causation_id`.

## 8. Other modules

### 8.1 Tasks (Task 8)
Statuses `open → in_progress → done`, `in_progress → open` (pause), `done → in_progress` (manager reopen), `cancelled` (manager). Technicians: own tasks, `open↔in_progress`, `in_progress→done`. Reassignment (manager) resets `in_progress→open`; emits `task.assigned` (old and new assignee notified by the consumer). Optimistic `version` ⇒ `409 VERSION_CONFLICT`. Invalid transition `409 TASK_INVALID_TRANSITION`.

### 8.2 Leave (Task 9)
```mermaid
stateDiagram-v2
  [*] --> pending: request (reserve balance, create allocations)
  pending --> approved: approve (reservation→consumption)
  pending --> rejected: reject (release, release allocations)
  pending --> cancelled: requester cancels (release)
  approved --> cancelled: before start (release)
```
Request carries `start_date`, `end_date`, `first_day_part`, `last_day_part` (`full|am|pm`; multi-day first ∈ full/pm, last ∈ full/am; single day one part). The service expands working days (Mon–Fri minus company holidays) into `leave_day_allocations` (`full`=[0,2), `am`=[0,1), `pm`=[1,2)); the exclusion constraint `(user_id, day, slot &&) WHERE released_at IS NULL` enforces: am+pm allowed, am+am / pm+pm / full+any rejected (`409 LEAVE_OVERLAP`) even under concurrency. `days_requested` = full 1.0, half 0.5. Balance row locked `FOR UPDATE`; sick leave bypasses balance but still allocates (no double-booking). Backdating > 30 days only for sick leave. Approve/reject re-validates under lock and is idempotent by status. Self-approval prohibited (owner exception audited). Events: `leave.requested|approved|rejected|cancelled`.

### 8.3 Chat and media (Task 10)
Socket.IO namespace `/chat`, Redis adapter, handshake token via same JWT guard; user joins `user:{id}` and `room:{id}` per active membership; membership re-checked per event (cache TTL 30 s, invalidated by `chat.member.*` consumer and on deactivation).

| Direction | Event | Payload | Rules |
|---|---|---|---|
| C→S | `message:send` | `{room_id, client_message_id, body?, attachment_ids?[]}` ack `{message}` | member; body ≤ 4000; ≤ 5 ready attachments owned by sender |
| C→S | `message:read` | `{room_id, up_to_seq}` | member; monotonic `last_read_seq` |
| C→S | `room:sync` | `{room_id, after_seq}` | returns missed messages |
| S→C | `message:new` | message (incl. `seq`) | to room |
| S→C | `message:read` | `{room_id, user_id, last_read_seq}` | to room |
| S→C | `presence:update` | radar entry | managers room |

**Read state is `last_read_seq` everywhere** — DB column, REST (`POST /chat/rooms/:id/read {up_to_seq}`), socket event, `message:read` broadcast, tests. "Read by" for a message = members with `last_read_seq >= message.seq` (groups ≤ 200). Persist before broadcast; REST history/send are equivalent fallbacks. DM creation idempotent via `dm_key`.

Media (S3-compatible, EU): `POST /media/uploads` (membership, type ∈ jpeg/png/webp/heic, ≤ 10 MB → pending row + 5-min pre-signed PUT) → client PUT → `POST /media/uploads/:id/complete` (HEAD, size, magic bytes, EXIF GPS strip recommended → `ready`) → `GET /media/:id/download-url` (membership re-check, 5-min GET). Private bucket, SSE, pending purged after 1 h.

### 8.4 Notifications (Task 11)
Policy consumers map domain events to recipients and templates (`de` default, `en`), inside one transaction: insert `notifications` (unique `(user_id, dedupe_key)`; conflict ⇒ skip), insert `push_deliveries(queued)` per active device, append `notification.requested`. The push dispatcher consumes `notification.requested`, calls `expo-server-sdk` (`chunkPushNotifications`, `sendPushNotificationsAsync`), stores tickets; a delayed job (~15 min) reads receipts. `DeviceNotRegistered` ⇒ `is_active=false`. Transient errors retry (30 s ×2, max 5); permanent errors do not. Sweeper re-enqueues stale `queued` deliveries. Chat pushes go only to members without a live socket, collapsed per room. Payload `data` has routing ids only. Push failure never affects business state.

| Domain event | Recipients | `dedupe_key` |
|---|---|---|
| `leave.requested` | managers/owner | `leave:{id}:requested` |
| `leave.approved/rejected` | requester | `leave:{id}:{decision}` |
| `task.assigned` / `task.status.changed` | assignee (old+new) / managers | `task:{id}:assigned:{assignee}` / `task:{id}:status:{to}:{version}` |
| `chat.message.created` | offline members | `chat:{room}:{seq}` |
| `time.entry.corrected` | employee | `time:{entry}:corrected` |
| `time.shift.flagged` | managers | `shift:{id}:flagged` |
| `export.completed` | requester | `export:{id}:ready` |

### 8.5 Exports (Task 5)
`POST /exports` → one transaction: create `export_jobs(queued)` + audit + `export.requested` ⇒ `202 {id}`. Export worker (consumer; 3 attempts, idempotent: same params + `source_snapshot_hash` reuses a succeeded job unless `force`) generates file(s) to storage, then sets `succeeded` and emits `export.completed` (or `export.failed`). Download URLs signed 5 min; create/download audited.

Read contracts (versioned `v1`): `TimeSummaryRow` (active segments, clipped at company-local midnight), `RateRow`, `LeaveRow` (approved allocations), `MaterialCostRow` (**source pending Materials decision**; until a source exists the material bucket is empty with warning `EXPORT_MATERIALS_UNAVAILABLE`, never silently omitted).

- **DATEV** (`LodasAdapter`, `LugAdapter` behind `DatevExporter`): layouts, encoding, wage-type mapping and header data come from official DATEV docs and the payroll provider **[VERIFY]**; not invented. Preconditions: personnel numbers present; no open/`needs_review` entries (else `EXPORT_PRECONDITION_FAILED`; owner may `include_incomplete`, recorded). `format_version` stored.
- **PDF timesheet** (`pdfkit` [R]): per employee-month; daily table, totals vs target, leave days, corrections, unverified marker (boolean only), signature block, revision, SHA-256 footer. Workflow `generated → employee confirm → manager finalize`; new corrections ⇒ new revision, previous `superseded`. No legal signature claim.
- **Job-costing CSV**: buckets labor/travel/material kept separate; `break` and project-less work excluded with warning; hours summed then rounded to 2 decimals (no per-segment rounding); missing rate ⇒ empty cost + `EXPORT_MISSING_RATE`; UTF-8 BOM, `;`, decimal comma.

## 9. Authentication, authorization, RBAC (Task 2)

Tokens: RS256 access JWT 15 min (`sub`, `role`, `sid`); opaque rotating refresh (hashed, 30 days, reuse revokes family); argon2id; throttled login. Logout revokes family and device token. Deactivation: DB status + Redis revocation set (sockets disconnected immediately; REST within ≤ 15 min) and `employee.deactivated`.
Pipeline: `JwtAuthGuard` → `RolesGuard` (`@Roles`) → service-level `PolicyService.can(actor, action, resource)`. Request context (user, role, correlation id) via `AsyncLocalStorage`. **No tenant context.** Default deny; every route needs an explicit policy decorator; a resource the actor may not see returns `404` (own-record and membership rules) or `403` (role denial).

Permission matrix (O owner, M manager, T technician; *any* = across the company):

| Resource / action | O | M | T |
|---|---|---|---|
| Company settings | read/write | read | – |
| Users list/read | any | any (no payroll fields) | own |
| Users create/edit/deactivate/role | any | technician only, no role change | – |
| Vehicles | write | read, assign | own read |
| Projects, clients | write | write | read assigned/active |
| Cost rates | write | – | – |
| Time transition / state | own | own | own |
| Time entries / summaries | any | any | own |
| Time corrections | any | any | dispute own |
| Presence, review flags, sync conflicts | read | read | – |
| Verification detail (coordinates) | read | read | own outcome only |
| Tasks create/assign/cancel | any | any | – |
| Task status/checklist | any | any | own assigned |
| Leave create/cancel | own | own | own |
| Leave approve/reject | any | any (not own) | – |
| Leave balance adjust | any | – | – |
| Chat group create / moderate | any | any | – |
| Chat read/send, media | member | member | member |
| Exports DATEV | create/download | – | – |
| Exports PDF/CSV | any | any | own timesheet |
| Audit log; DLQ view/replay | read | – | – |
| Materials catalog/log | write | write/log | log (**OPEN owner**) |

Audit convention: `AuditService.record({action:'entity.verb', entityType, entityId, before?, after?, reason?})` inside the business transaction; mandatory for user/role changes, project/geofence changes, corrections, leave decisions, task assignment, exports, timesheet finalize, moderation, DLQ replay/discard, login failures, token reuse.

## 10. Security

TLS/HSTS/`helmet`/CORS allowlist; secrets from a secret manager; DTO whitelist validation; parameterized SQL only; server-generated storage keys; throttling (login 5/min per IP+email, sync 30/min/device, default 120/min/user); upload quotas; encryption at rest; no coordinates, message bodies or tokens in logs, audit snapshots or event payloads; dependency hygiene. No compliance claim.

## 11. API conventions

`/api/v1`, JSON UTF-8, Bearer JWT. UUID ids; instants ISO-8601 `Z`; dates `YYYY-MM-DD` (company-local). Success `{data, meta:{request_id}}`; lists keyset-paginated `?limit=50&cursor=` (max 200). Errors `{error:{code,message,details[],request_id}}`: 400 `VALIDATION_FAILED`, 401 `AUTH_*`, 403 `FORBIDDEN`, 404, 409 conflict, 422 domain rule, 429, 5xx `INTERNAL`. Namespaces `AUTH_ TIME_ GEO_ SYNC_ TASK_ LEAVE_ CHAT_ MEDIA_ PUSH_ EXPORT_ EVENT_`. `Idempotency-Key` accepted on mutating non-sync endpoints (24 h); `version`/`If-Match` on mutable resources.

## 12. Background jobs

| Job / queue | Trigger | Retry |
|---|---|---|
| `outbox-publisher` | poll ~1 s / LISTEN | continuous with backoff |
| per-consumer queues (`presence`, `notify-policy`, `push`, `push-receipts`, `export`, `gateway-membership`) | outbox | 5× exponential; DLQ |
| `push-sweeper`, `outbox-purge`, `inbox-purge`, `geo-purge`, `sync-scrub`, `media-purge-pending`, `shift-watchdog` | cron | next run |

## 13. Observability

`pino` JSON logs with `request_id`, `correlation_id`, `event_id`, `user_id`; redaction of auth data, coordinates, bodies. `X-Request-Id` in/out and propagated into outbox events and jobs. Prometheus-style metrics (HTTP, DB pool, sync results by status, outbox lag, queue depth, DLQ, push outcomes, socket connections, export durations). Health `/health/live`, `/health/ready` (DB, Redis; outbox lag as degraded signal).

## 14. Testing architecture (planned)

| Layer | Approach |
|---|---|
| Unit | State-machine table; geofence classification; leave expansion and slot logic; effective-timestamp math; cost rounding; envelope building |
| Integration | Real PostgreSQL+PostGIS per CI worker from template DB; real Redis container for BullMQ |
| Authorization | Table-driven: every route × role × own/other resource; route without policy fails CI |
| Time/geofence | First clock-in creates shift + segment + verification atomically; location on non-permitted transition rejected with nothing persisted; fault injection between geofence evaluation and persistence; 20-way concurrency |
| Events: outbox atomicity | Fault injection after the domain write and after `append`: either both or neither row exists |
| Events: publisher | Crash between enqueue and `published_at` ⇒ duplicate delivery, no loss; `SKIP LOCKED` with two publishers |
| Events: consumers | Same event delivered N times ⇒ one effect; inbox and effects commit together; consumer crash mid-effect retries correctly |
| Events: retries/DLQ | Transient failure retries with backoff; permanent failure to DLQ; replay reprocesses once; DLQ does not block queue |
| Events: ordering | Shuffled `time.state.changed` deliveries ⇒ presence converges; chat `seq` order independent of delivery |
| Redis/BullMQ | Redis restart during processing; outbox backlog drains afterwards; job-id dedupe |
| Sync | Replay ×5, shuffled retries, partial failure, clock skew, interrupted response, ledger unique under parallel duplicates; sync operation emits domain events with `source='sync'` and no client-op event exists |
| Leave | am+pm same date accepted; am+am, pm+pm, full+half either order rejected incl. parallel; multi-day mixed parts; balance concurrency |
| Chat/realtime | `socket.io-client`: auth, membership, reconnect catch-up by `seq`, `last_read_seq` monotonic and replay-safe, non-member denial |
| Notifications | Dedupe, device invalidation, retry, push failure does not roll back state; Expo mocked in CI |
| Exports | Golden files, reconciliation, precondition failures, idempotent regeneration, materials-unavailable warning |
| Contract | OpenAPI snapshot; shared types; event envelope and catalog schema snapshot |
| E2E/security | "Day in the life", dead-zone replay; token reuse, rate limit, upload abuse |

## 15. Endpoint inventory (`/api/v1`)

| Module | Endpoints | Roles |
|---|---|---|
| Auth | `POST /auth/login|refresh|logout`, `/auth/password/change|reset-request|reset-confirm`, `/auth/invitations/accept`, `GET /me` | public/any |
| Admin | `GET/POST /users`, `GET/PATCH /users/:id`, `POST /users/:id/deactivate|reactivate|invite`; `GET/POST /clients`; `GET/POST /projects`, `GET/PATCH/DELETE /projects/:id`; `GET/POST /vehicles`, `PATCH /vehicles/:id`, `POST /vehicles/:id/assignments`; `GET/PUT /users/:id/cost-rates`; `GET/PATCH /company/settings`; `GET /audit-log` | O,M (per matrix) |
| Time | `GET /time/state`, `POST /time/transitions`, `GET /time/entries`, `GET /time/summary`, `POST /time/corrections`, `GET /time/review-flags`, `POST /time/entries/:id/dispute`, `GET /presence` (+WS) | per matrix |
| Geo | `GET /time/entries/:id/verification` (audited) | O,M; T own outcome |
| Sync | `POST /sync/batch`, `GET /sync/ops/:op_id`, `GET /sync/conflicts`, `POST /sync/conflicts/:id/resolve` | T,M,O · M,O |
| Tasks | `GET/POST /tasks`, `GET/PATCH /tasks/:id`, `POST /tasks/:id/assign|status`, `PATCH /tasks/:id/checklist/:item_id`, `GET /tasks/mine` | per matrix |
| Leave | `POST/GET /leave/requests`, `GET /leave/requests/:id`, `POST /leave/requests/:id/approve|reject|cancel`, `GET /leave/balances/me`, `GET/POST /users/:id/leave-balances/adjustments` | per matrix |
| Chat | `GET/POST /chat/rooms`, `POST /chat/dm`, `GET /chat/rooms/:id`, `POST/DELETE /chat/rooms/:id/members`, `GET/POST /chat/rooms/:id/messages`, `POST /chat/rooms/:id/read` `{up_to_seq}`, `DELETE /chat/messages/:id` | per matrix |
| Media | `POST /media/uploads`, `POST /media/uploads/:id/complete`, `GET /media/:id/download-url` | members |
| Notifications | `POST /devices`, `DELETE /devices/:id`, `GET /notifications`, `POST /notifications/:id/read` | own |
| Exports | `POST/GET /exports`, `GET /exports/:id`, `GET /exports/:id/download-url` | per matrix |
| Timesheets | `GET /timesheets`, `POST /timesheets/:id/confirm|finalize` | T own · M,O |
| Ops | `GET /ops/dead-letters`, `POST /ops/dead-letters/:id/replay|discard`, `GET /ops/outbox/status` | O |
| Materials | `GET/POST/PATCH /materials`, `POST/GET /material-logs` | **OPEN owner** |
