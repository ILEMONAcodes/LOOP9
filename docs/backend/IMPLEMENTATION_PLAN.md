# Counted Tech — Backend Implementation Plan

Team: three backend developers, **fixed ownership**. Roadmap: nine weeks, five phases (unchanged from the overview).
Related: `PRD.md` (requirements, FR/BR/AC IDs) · `DDS.md` (tables) · `ARCHITECTURE.md` (designs, API inventory, state machines, sync protocol, export specs, test strategy).
This is a plan, not a guarantee; see §10 for feasibility.

---

## 1. Task ownership (fixed)

| Dev | Tasks | Designated reviewer (peer review, not ownership) |
|---|---|---|
| **Developer 1** | 1 Project & Test DB Setup · 2 Auth & RBAC · 3 Admin Functionalities · 4 Time-Tracking State Machine | T1←Dev2, T2←Dev3, T3←Dev3, T4←Dev2 |
| **Developer 2** | 5 Export Services · 6 PostGIS Geofencing Engine · 7 Offline Batch Sync Module | T5←Dev1, T6←Dev1, T7←Dev3 |
| **Developer 3** | 8 Tasks & Work Orders · 9 Absence & Leave · 10 Team Chat & Media · 11 Push Notification Service | T8←Dev1, T9←Dev2, T10←Dev2, T11←Dev1 |

Not in the 11 tasks: **Materials** (catalog, logs, stock) — unassigned (PRD Q2). Contracts are defined so Tasks 5 and 7 are not blocked; implementation waits for a decision. Other not-in-scope items: UI work, Expo scaffold, monorepo shell (Phase 1 shared-types package is a team activity, coordinated by Dev1).

## 2. Shared interfaces to agree early

"Coordinator" drafts the contract and runs the decision; it does **not** change task ownership. "Latest" = last practical point before dependents diverge.

| # | Interface | Coordinator | Must agree | Decision / contract needed | Latest | Dependent tasks |
|---|---|---|---|---|---|---|
| C1 | DB schema ownership & migration conventions | Dev1 | Dev2, Dev3 | Migration tool, naming, table ownership (DDS §1), singleton company_settings, FK/index conventions; confirm no tenant keys or RLS | End W1 | All |
| C2 | Auth, RBAC, resource-ownership and membership rules | Dev1 | Dev2, Dev3 | JWT claims, `@Roles`, `PolicyService.can()`, cross-user/resource denial semantics, permission matrix | End W1 (stub guard by W1 D3) | 3–11 |
| C3 | API response, pagination, validation, error formats | Dev1 | Dev2, Dev3 | Envelope, cursor pagination, error codes namespaces, `Idempotency-Key` | End W1 | All endpoints |
| C4 | Timestamps, time zones, date boundaries | Dev1 | Dev2, Dev3 | UTC `timestamptz`; `company_settings.timezone`; `ClockService`; local-midnight rules | End W1 | 4,5,7,9 |
| C5 | Time-entry & domain-event contract | Dev1 | Dev2, Dev3 | Segment fields, `TimeSummaryRow`, outbox event names/payloads (`time.*`) | W2 mid | 5,6,7,11 |
| C6 | Offline-sync event formats, idempotency, ordering, conflicts | Dev2 | Dev1, Dev3 | Envelope, event type registry & payload schemas, `SyncHandler` interface, result statuses | W2 end (types), W4 (final per handler) | 4,7,8,9,10 |
| C7 | Notification triggers, payloads, producer interface | Dev3 | Dev1, Dev2 | `NotificationRequest`, trigger list, dedupe keys, localization, outbox usage | W2 end | 3,4,8,9,10,11 |
| C8 | Media storage & upload authorization | Dev3 | Dev2 | `StorageService` (put/head/sign get/put/delete), key layout, signed-URL TTLs | W3 end | 5 (export files),10 |
| C9 | Export source-data contracts & job-status reporting | Dev2 | Dev1, Dev3 | `TimeSummaryRow`, `MaterialCostRow`, `RateRow`, `LeaveRow`; job states; warning codes | W3 end | 3 (rates),4,5,9 |
| C10 | Audit-event conventions | Dev1 | Dev2, Dev3 | `AuditService.record` signature, action naming, redaction allowlists | End W1 | All |
| C11 | Geofence verify interface (Task 4 ↔ Task 6) | Dev2 | Dev1 | `GeofenceVerifyInput/Result` (Arch §6), transaction participation | W2 end | 4,6,7 |
| C12 | Chat group/member creation interface (Task 3 ↔ Task 10) | Dev3 | Dev1 | `ChatRoomsService.createGroup/addMember` signature, authorization | W5 | 3,10 |
| C13 | Presence read-model & socket event | Dev1 | Dev3 (gateway infra) | `presence:update` payload, shared Socket.io module/adapter | W5 | 3,4,10 |

Rule: a contract is "agreed" when it is merged as a short interface file/doc + stub implementation in the shared types package and signed off by all listed developers in the PR.

## 3. Event-driven implementation rules (apply across all tasks)

These are implementation constraints, not optional later enhancements; they follow `ARCHITECTURE.md` and `DDS.md`.

1. **Command path stays synchronous:** authenticate/authorize, validate, mutate authoritative PostgreSQL state, write the audit row, append required event(s) to `outbox_events`, then commit and respond. The business change, audit and outbox rows are one transaction.
2. **Outbox foundation is split by ownership:** Task 1 owns `outbox_events`, the event envelope/types and `OutboxService.append(tx, event)`; each producer owns its event definitions and emits them from the transaction that commits its state change. Task 11 owns the publisher, subscription registry, BullMQ consumer framework, `consumed_events` inbox, retries, `dead_letter_events`, audited replay/discard and operational metrics.
3. **At-least-once, not exactly-once:** assume duplicate and out-of-order delivery. Each consumer records `(consumer, event_id)` in `consumed_events` in the same transaction as its database effects. External effects use stable dedupe keys or persisted delivery/status rows. Do not rely on BullMQ job IDs as the only idempotency protection.
4. **PostgreSQL is authoritative:** Redis/BullMQ carries jobs and retry state only. A Redis loss must be recoverable from PostgreSQL outbox rows and delivery state. Workers run from the same codebase as a separate process; do not introduce Kafka, RabbitMQ, NATS or a second broker.
5. **Keep offline sync distinct:** `sync_ledger` records client operations; client operations are not domain events. Sync calls the same domain services as REST, and successful state changes emit the same domain events with `source='sync'` and `causation_id=op_id`. Each operation is its own transaction; the batch is not atomic.
6. **Keep async work genuinely async:** export generation, notification policy/dispatch, purges, watchdogs and cross-module reactions run through workers/jobs. Return a job/resource acknowledgement from the request path. Chat persistence and acknowledgement are synchronous; socket broadcast is post-commit best-effort, with `room:sync` recovery by sequence.
7. **Single-tenant is fixed:** use the singleton `company_settings` row. Do not add organization/tenant IDs, tenant context/middleware, tenant scoping, RLS or tenant provisioning. Still enforce role checks, resource ownership, active chat membership, device ownership and audit policy.
8. **Naming follows the source documents:** use `outbox_events`, `consumed_events`, `dead_letter_events`, `sync_ledger`, and `sync_conflicts` exactly as specified in `DDS.md`; do not create parallel tables such as `domain_outbox` or `sync_events`.

## 4. Task specifications

Classification key: **R** Ready to begin · **P** Parallel after contracts · **B** Blocked until prerequisite · **I** Integration required.

### Task 1 — Project and Test Database Setup (Dev1)
- **Objective/scope**: Postgres 16+PostGIS foundation, migration tooling, conventions, test-DB strategy, seed factories, CI wiring (backend).
- **Deliverables**: Docker Compose (Postgres+PostGIS, Redis) *specification* and CI service config; migration framework + baseline migration (`company_settings` singleton, `users`, `audit_log`, `outbox_events`, extensions); `TransactionService`; test harness (template DB → per-worker DB clones; factories; truncate/rollback strategy); conventions doc section (DDS §1) adopted by team; `ClockService` to freeze time in tests.
- **Prerequisites**: none. **Class: R** (W1 day 1).
- **Entities/contracts**: C1, C4, C10.
- **Acceptance/tests**: migrations apply on empty DB and upgrade previous snapshot; PostGIS available (`SELECT postgis_version()`); two parallel test workers don't interfere; `EXPLAIN`-level check that `GIST` indexes are used in a sample query.
- **Integration**: all developers run migrations/tests on it; Dev2 reviews.
- **DoD**: README run steps verified by another dev on a clean machine; CI green; conventions merged.

### Task 2 — Authentication and Authorization (Dev1)
- **Objective/scope**: Login, refresh rotation, logout, invitations/password reset, guards, RBAC, policy service, rate limiting, audit service.
- **Deliverables**: `AuthModule`, `JwtAuthGuard`, `RolesGuard`, `PolicyService`, audit service, permission matrix as code (single source), resource-ownership test utilities.
- **Prerequisites**: Task 1 baseline (users table). Guard *interface/stub* released W1 D3 to unblock others (**P**). Full implementation **R** after Task 1 baseline.
- **Contracts**: C2, C3, C10.
- **Acceptance**: AC-X1, AC-X2 harness; refresh reuse revokes family; deactivated user blocked ≤ 15 min (sockets immediately); brute-force throttling; argon2id; no tokens in logs.
- **Integration**: every module consumes guards; socket auth shared with Task 10.
- **DoD**: matrix test generated for every registered route fails CI if a route has no policy.

### Task 3 — Admin Functionalities (Dev1)
- **Objective/scope**: users/employees (invite, edit, deactivate), clients, projects (coordinates + radius), vehicles/assignments, cost rates, company settings, audit-log query, chat-group creation facade.
- **Deliverables**: endpoints per the Architecture endpoint inventory (§15); validation (coordinate ranges, radius 25–2000); audit events for all mutations; `ProjectsService.getGeofence(projectId)` used by Task 6; `UserDirectory` interface for others (lookup active users, roles).
- **Prerequisites**: Tasks 1–2. Users/projects CRUD **P after C2/C3** (W2). Chat-group creation **B** on C12 and Task 10 schema (W7). Cost rates **B** on C9.
- **Acceptance**: manager cannot change roles; unauthorized resource access is denied without leaking protected records; deactivate revokes sessions & devices; every mutation audited.
- **Integration**: Task 6 (project geofence), Task 5 (rates, personnel numbers), Tasks 8–10 (user lookup), Task 11 (device cleanup on deactivate).
- **DoD**: permissions matrix tests pass; audit entries asserted in tests.

### Task 4 — Employee Time-Tracking State Machine (Dev1)
- **Objective/scope**: Arch §6 in full: transitions, segments, durations, corrections, review flags, presence read model, domain events.
- **Deliverables**: `TimeService.applyTransition(ctx, cmd)` (shared by REST and sync), corrections API, summary API, `shift-watchdog` job, presence service + `presence:update`.
- **Prerequisites**: Tasks 1–2; projects table (Task 3). Design & pure state-machine unit tests **R** from W1. Service **P after C4/C5/C11** (W3). Geofence call **I** with Task 6 (stub until Task 6 ready). Exposing `applyTransition` signature to Dev2 by W3 D2 is a milestone.
- **Acceptance**: AC-T1–T4; property-style test: random valid/invalid sequences never produce overlap or two open segments; 20-way concurrency test; correction preserves history.
- **Integration**: Task 6 (verification in same tx), Task 7 (`time.transition` handler), Task 5 (`TimeSummaryRow`), Task 11 (`time.corrected`, `time.shift_flagged`).
- **DoD**: DB constraints exist (partial unique, exclusion) and are covered by a test that bypasses the service.

### Task 5 — Export Services (Dev2)
- **Objective/scope**: Arch §8.5 — job pipeline, DATEV adapters (LODAS, Lohn und Gehalt), PDF timesheets + signing workflow, job-costing CSV, auditing.
- **Deliverables**: `export_jobs/files/timesheets` migrations; BullMQ processor; source-contract implementations; CSV exporter; PDF generator; DATEV adapter interface + implementations once specs verified; audit & download-URL endpoints.
- **Prerequisites**: **Contract design R** from W1 (C9). Pipeline skeleton **P** after Task 1 + C8 (W3). Real-data generation **B** on Task 4 data model (W4) and materials decision (for material rows). DATEV adapters **B** on official DATEV docs/provider mapping (PRD Q1) — verification coordinator: Dev2 with product owner; unrelated work continues.
- **Acceptance**: AC-E1–E3; golden files; precondition failures (open shifts, missing personnel number); idempotent re-generation; permissions per matrix; audit entry for create/download.
- **Integration**: Task 4 (time), Task 9 (leave rows), Materials (gap), Task 3 (rates/personnel numbers), Task 10 `StorageService`.
- **DoD**: reconciliation test (CSV totals = DB totals); DATEV "verified with provider" checkbox explicitly open until real test import done.

### Task 6 — PostGIS Geofencing Engine (Dev2)
- **Objective/scope**: Arch §6 — project geometry usage, evaluation algorithm, verification persistence, retention purge, privacy enforcement.
- **Deliverables**: `GeoModule`, `GeofenceService.verify()`, `geofence_verifications` migration, `geo-purge` job, threshold config via `company_settings.settings`, privacy guard rejecting non-permitted location input.
- **Prerequisites**: Task 1 (PostGIS), projects schema (Task 3 migration W2). Design & algorithm unit tests **R** (W1–2). Service **P after C11**; persistence **I** with Task 4 transaction.
- **Acceptance**: AC-G1–G4; boundary matrix (radius exactly, ±accuracy, lat/lng swapped, poles/antimeridian sanity, SRID mismatch); verification immutable; purge nulls coordinates.
- **Integration**: Task 4 (call site), Task 7 (offline `captured_at` handling).
- **DoD**: privacy test asserts no coordinates stored for rejected inputs; thresholds documented for product confirmation.

### Task 7 — Offline Batch Sync Module (Dev2)
- **Objective/scope**: Arch §7 — `/sync/batch`, ledger, handler registry, timestamps, conflicts, protocol versioning.
- **Deliverables**: `sync_ledger`, `sync_conflicts` migrations; controller; processing engine; `SyncHandler` interface + registry; handlers: `time.transition` (Task 4), task/leave/material/chat handlers (call owning services); conflict endpoints; fixtures for mobile team (sample batches).
- **Prerequisites**: Engine with fake handlers **P after C6** (W3). `time.transition` handler **B** on Task 4 `applyTransition` (W3 D2–W4). Task/leave handlers **B** on Tasks 8/9 service methods (W5–6). Chat handler **B** on Task 10.
- **Acceptance**: AC-S1–S4; kill-process-mid-batch test; 100-event batch perf < 5 s; clock-skew fixtures; per-entity dependency skipping; ledger unique constraint verified under parallel duplicate submission.
- **Integration**: Tasks 4, 6, 8, 9, 10, Materials; mobile team consumes the contract (C6) — publish OpenAPI + JSON examples.
- **DoD**: offline replay scenario test (a full simulated technician day, shuffled retries) passes.

### Task 8 — Tasks and Work Orders (Dev3)
- **Objective/scope**: Arch §8.1 — tasks, checklists, assignment/reassignment, status machine, optimistic locking, notifications, audit.
- **Deliverables**: migrations (`tasks`, `task_checklist_items`, history), endpoints, `TaskService.changeStatus/toggleChecklist` used by sync, notification triggers `task.assigned/status_changed`.
- **Prerequisites**: Tasks 1–3 (projects, users). Schema/design **R** W1–2; implementation **P after C2/C3/C7** (W4–5).
- **Acceptance**: technician only own tasks; invalid transition 409 `TASK_INVALID_TRANSITION`; concurrent update → one wins, other `VERSION_CONFLICT`; reassignment notifies both.
- **Integration**: Task 7 handler, Task 11 triggers, Task 3 user lookup.
- **DoD**: all transitions covered by table-driven test; authorization matrix tests.

### Task 9 — Absence and Leave Management (Dev3)
- **Objective/scope**: Arch §8.2 — requests, approvals, ledger/balances, holiday handling, notifications.
- **Deliverables**: migrations (`leave_*`, `public_holidays` seed for configured regions), endpoints, `LeaveService` (create/cancel for sync), working-day calculator, notifications.
- **Prerequisites**: Tasks 1–3; Task 11 core for push (can be stubbed via outbox). Design **R** W1–2; implementation **P after C4/C7** (W5).
- **Acceptance**: AC-L1/L2; overlap exclusion; sick leave without balance; holiday/half-day computation tests (incl. year boundary, Easter-based holidays); approve idempotent.
- **Integration**: Task 7 handlers; Task 5 `LeaveRow`; Task 4 presence (`on_leave`); Task 11.
- **DoD**: concurrency test (N parallel requests) passes; policy defaults documented as assumptions.

### Task 10 — Team Chat and Media (Dev3)
- **Objective/scope**: Arch §8.3 — Socket.IO gateway, REST history, membership authz, read receipts, media upload/download, retention.
- **Deliverables**: chat/media migrations, `ChatGateway` with Redis adapter, `MediaService` over `StorageService`, upload validation, purge job, group/member service for Task 3.
- **Prerequisites**: Task 2 socket auth; C8, C12, C13. Contracts & schema **R/P** W3–5; implementation phase 4 (W7–8).
- **Acceptance**: non-member cannot join/send/read/download (REST & socket); reconnect catch-up returns missed messages; duplicate `client_message_id` dedupe; upload type/size enforcement; signed URL expiry; EXIF GPS stripped (if enabled).
- **Integration**: Task 3 (group creation), Task 11 (chat push), Task 7 (chat send handler), Task 4 (presence gateway infra).
- **DoD**: `socket.io-client` integration suite in CI; storage emulator (MinIO container) used in tests.

### Task 11 — Push Notification Service (Dev3)
- **Objective/scope**: Arch §8.4 — device tokens, outbox consumer, templates, Expo dispatch, receipts, retries, observability.
- **Deliverables**: `user_devices`, `notifications`, `push_deliveries` migrations; event tables `outbox_events`, `consumed_events`, `dead_letter_events` are owned as specified across Tasks 1 and 11; BullMQ processors; `NotificationService`/`NotificationRequest` API; trigger map; metrics.
- **Prerequisites**: Task 1 owns the outbox table and append interface from W1; Task 2 provides device endpoints. Publisher, inbox, consumer registry, retry/DLQ/replay and metrics **P** W3–4 (pulled forward because leave/task pushes land in Phase 3); Expo calls mocked via `expo-server-sdk` stub in CI.
- **Acceptance**: `DeviceNotRegistered` deactivates token; retry/backoff tests; duplicate trigger yields one notification; token re-registered by another user moves; business transaction not rolled back by push failure.
- **Integration**: all producers (3, 4, 8, 9, 10, 5 `export.ready`).
- **DoD**: end-to-end sandbox test with a real Expo test device before launch (Phase 5).

### Definition of Done — applies to every task
1. Acceptance criteria and listed tests pass in CI; peer reviewer approved.
2. Migrations reviewed, reversible (or expand/contract noted), run on clean and snapshot DB.
3. Endpoints in OpenAPI; error codes from shared namespaces; pagination per C3.
4. Authorization and resource-ownership tests added (matrix rows) — no route without a policy.
5. Audit events and outbox events emitted per contract; sensitive data redacted.
6. Logs/metrics added; no secrets, coordinates or message bodies in logs.
7. Short module README (responsibilities, interfaces, runbook notes).
8. Demo to the team at the phase checkpoint.

## 5. Parallelism overview

| Can start now (**R**) | Parallel once contracts agreed (**P**) | Blocked (**B**) | Integration (**I**) |
|---|---|---|---|
| T1 setup; T2 design; T4 state-machine pure logic/tests; T5 source contracts (C9) & PDF layout design; T6 algorithm + unit tests; T7 envelope/protocol spec; T8/T9/T10/T11 designs, NotificationRequest (C7), outbox design | T2 guard stubs → T3–T11 can code against them; T3 users/projects; T6 service after C11; T7 engine with fake handlers after C6; T11 publisher/consumer core after Task 1 outbox interface and C7; T5 pipeline after C8/C9 | T4 service ← T1+T2+projects; T7 time handler ← T4; T7 task/leave handlers ← T8/T9; T5 real exports ← T4 data (+materials decision); DATEV adapters ← official specs; T3 chat-group ← C12 + T10 schema | T4⇄T6 (tx); T4⇄T7; T7⇄T8/T9/T10; T5⇄T4/T9; T11⇄all producers; T10⇄T3 |

## 6. Roadmap alignment (nine weeks, five phases preserved)

Backend work mapped to the overview's phases. Phase scope lists in the overview (e.g., Expo scaffold, web dashboard) belong to other tracks.

### Phase 1 — Foundation (W1–2)
| | Dev1 | Dev2 | Dev3 |
|---|---|---|---|
| W1 | T1 (DB, migrations, test harness, CI); T2 skeleton + guard stub D3; draft C1–C4, C10 | Draft C6, C9, C11; T6 algorithm & tests; T5 source contract; T7 protocol spec | Draft C7, C8; T11 consumer/publisher design against Task 1 outbox interface; T8/T9/T10 schema designs |
| W2 | T2 complete (login, refresh, RBAC, audit); T3 users + projects CRUD; T4 state-machine logic/tests | T6 schema PR; T7 ledger schema; C6/C11 agreed; T5 timesheet layout | T11 notification/device migrations and consumer framework; T8/T9 migrations (after C1); review C2/C3 |
| **Exit gate G1 (end W2)** | CI runs migrations+tests on PostGIS DB; login/refresh/logout; RBAC + resource-ownership and authorization test suite green; users & projects CRUD; C1–C4, C7, C10, C11 signed; C5 draft done; outbox append contract and baseline migration available |

### Phase 2 — Time and location (W3–4)
| | Dev1 | Dev2 | Dev3 |
|---|---|---|---|
| W3 | T4 `applyTransition` (published D2); transitions REST; concurrency tests | T6 service + verification persistence (against stub T4, real from D4); T7 engine w/ fake handlers | T11 core: devices, outbox publisher/consumer framework, Expo send (mock) |
| W4 | T4 corrections, summary, watchdog; T3 vehicles/cost-rate scaffolding | T7 `time.transition` handler; offline replay tests; C8/C9 agreed (W3 end) | T11 receipts/retries; start T8 |
| **Exit gate G2 (end W4)** | Shift lifecycle works online and via `/sync/batch`; geofence outcomes stored; AC-T1–T4, AC-G1–G4, AC-S1–S4 pass; offline replay of one simulated day; no duplicate segments under concurrency; push pipeline sends to Expo sandbox/mock |

### Phase 3 — Operations (W5–6)
| | Dev1 | Dev2 | Dev3 |
|---|---|---|---|
| W5 | T3 admin remainder (cost rates, company settings, audit endpoints); T4 presence read model + review flags; C12/C13 agreed | T7 handlers: task, leave, (material pending Q2); T5 pipeline + job-costing CSV | T8 tasks/checklists; T9 leave requests/balances |
| W6 | T4 hardening; T3 vehicles; security test suite expansion | T5 PDF timesheets + signing workflow; export audit | T9 approvals + notifications; T8 notifications; Task↔sync integration |
| **Exit gate G3 (end W6)** | Tasks, leave (AC-L1/L2), push for task/leave; sync handlers for time/task/leave; PDF & CSV generated from real data and reconciled; DATEV specs obtained (**escalation if not**) |

### Phase 4 — Admin and chat (W7–8)
| | Dev1 | Dev2 | Dev3 |
|---|---|---|---|
| W7 | T3 chat-group creation + member admin; presence gateway `presence:update`; audit-log polish | T5 DATEV adapters (LODAS) + validation; export hardening | T10 gateway, rooms, messages, receipts |
| W8 | Support integration/bug fixing; load/security tests; reviews | T5 DATEV (Lohn und Gehalt); chat sync handler; provider test import | T10 media upload/download; chat push; moderation |
| **Exit gate G4 (end W8 = feature freeze)** | All 11 tasks feature-complete; chat/media authz suites green; exports generated; DATEV test import done or formally flagged; OpenAPI frozen for launch; open defect list triaged |

### Phase 5 — QA and launch (W9)
No new features. Activities: end-to-end "day in the life" suite; **offline dead-zone simulation** (airplane-mode/long-queue replay, interrupted responses); security, RBAC and resource-ownership regression; load test (NFR-2); backup/restore drill; deployment runbooks, config per environment; client acceptance support; defect burn-down; go/no-go review.
**Exit gate G5**: zero open Sev-1/2 defects; all AC in PRD §8 green (AC-E3 contingent on provider); launch checklist signed.

### Overlaps explained
Phases are not walls for *design*: contracts for later phases are drafted early (e.g., C7/C8/C9 in W1–3) while implementation honors the phase order. Task 11 core runs in Phase 2 because Phase 3 push notifications depend on it; Dev3 has spare capacity then. Task 5's CSV/PDF start in Phase 3 (data exists after G2); the overview's Phase 4 DATEV scope is preserved.

## 7. Cross-developer integration checkpoints

| CP | When | Participants | Agenda / exit |
|---|---|---|---|
| CP1 | W1 end | All | Freeze C1–C4, C10; demo CI + guard stub |
| CP2 | W2 mid | All | C5, C6, C7, C11 sign-off; time-entry and event schemas |
| CP3 | W3 D2 | Dev1+Dev2 | `applyTransition` signature + fake data for sync/geo tests |
| CP4 | W4 end (G2) | All | End-to-end time+geo+sync demo; replay test |
| CP5 | W5 mid | Dev1+Dev3 (+Dev2) | C12/C13; leave/task notification payloads |
| CP6 | W6 end (G3) | All | Operations demo; export reconciliation; DATEV status |
| CP7 | W7 mid | Dev2+Dev3 | Storage use by exports and chat; export-ready push |
| CP8 | W8 end (G4) | All | Feature freeze, defect triage |
| CP9 | W9 mid | All | Launch readiness review |
| CP10 | W9 end | All + stakeholders | Go/no-go |

## 8. Milestones and measurable exit criteria (summary)

| Gate | Measure |
|---|---|
| G1 | CI green; 100% of routes have policy tests; resource-ownership and authorization suite passes; ≥ 5 contracts signed |
| G2 | 0 duplicate segments in 1,000-replay test; ≤ 5 s for 100-event batch; geofence boundary matrix 100% pass |
| G3 | Leave concurrency test (50 parallel) passes; CSV totals reconcile 100%; push retry tests pass |
| G4 | Chat suite (REST+socket) green; all endpoints documented; feature freeze |
| G5 | Defect and AC criteria above; deployment runbook rehearsed once |

## 9. Testing gates by type

| Test type | First required | Gate |
|---|---|---|
| Unit | continuous | every PR |
| Integration (real DB) | W1 | every PR |
| Authorization/resource ownership | W2 | G1 onward, extended each phase |
| Concurrency | W3 (time), W5 (leave, tasks) | G2, G3 |
| Sync/replay | W3 | G2, G3, G5 |
| Realtime | W7 | G4 |
| Export golden/reconciliation | W5 | G3, G4 |
| E2E & dead-zone simulation | W9 (scenarios prepared W6–8) | G5 |
| Security (upload, token, rate limit) | W6 | G4, G5 |

## 10. Blockers and external dependencies

| Item | Impact | Mitigation |
|---|---|---|
| Official DATEV specs, mapping, provider test import (PRD Q1) | DATEV (W7–8) | Request in W1; adapter interface + validation proceed; escalate at G3 if absent |
| Materials ownership (PRD Q2) | Job-costing material rows, `material.log_create` sync | Decide by end W2; otherwise material bucket exported empty with explicit warning |
| Mobile/web teams consuming sync & presence contracts | Integration | Publish OpenAPI + JSON examples by G2 |
| DPO/works-council review (PRD Q5) | Launch | Start W3; design is minimal-collection with configurable thresholds |
| EU storage and Redis/Postgres hosting choice | Env setup | Choose by W2 (Dev1 coordinates with devops) |

## 11. Risks and feasibility assessment

**Overall**: achievable with three developers *only if* scope stays at MVP, contracts freeze on time, and DATEV specifics arrive by ~W6. Without those, schedule risk is **high**. Not a guarantee.

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| Phase 2 overloads Dev2 (Tasks 6+7 both on the critical path in 2 weeks) | High / High | Start algorithm/protocol in W1; Dev3 (light W1–4) pair-reviews T7 and builds fake-handler fixtures; Dev1 publishes `applyTransition` by W3 D2 |
| Dev1 front-loaded (Tasks 1–2 gate everyone) | High / High | Guard stub W1 D3; baseline migration in W1 D2; contracts drafted by others in parallel |
| Dev3 under-used W1–4, then loaded W7–8 (chat+media+push) | Medium / Medium | Pull T11 core forward (done in plan); chat schema/gateway skeleton in W5–6 spikes |
| DATEV format unknown/changes | High / High | Early verification; isolated adapter; `format_version`; explicit "not verified" label until test import |
| Offline conflict semantics prove incomplete in the field | Medium / High | Conflict records + manager resolution UI contract; keep rejects non-destructive; dead-zone simulation in W9 |
| Geofence thresholds poor in practice (urban GPS) | Medium / Medium | Configurable via `company_settings.settings`; inconclusive never blocks; collect outcome metrics |
| Privacy/legal review demands changes (retention, consent) | Medium / High | Retention configurable; location minimized; changes are config/purge-level |
| Hidden integration cost in W9 | High / Medium | Integration checkpoints CP3–CP8; reserved W9 with no new features |
| Leave/holiday rules vary by employer | Medium / Medium | Ledger-based design with adjustments; defaults documented |
| Single points of failure (one owner per task) | Medium / Medium | Designated reviewers; module READMEs; shared contracts |
| Materials unowned | Medium / Medium | Decide by W2 (PRD Q2) |

**Scope-protection rules**: new features after G3 require removing equal work; Phase 5 accepts only defect fixes.

## 12. Cross-document consistency check (performed on these documents)

| Check | Result |
|---|---|
| 11 tasks, owners as specified | Consistent (§1) |
| Time state machine identical in PRD AC, DDS (idle = no open shift), Arch §6, sync conflict rules | Consistent; assumptions labelled [ASM] |
| Permissions: PRD roles ↔ Arch §9 matrix ↔ endpoint inventory | Consistent; self-approval rule noted |
| Notification triggers: Arch §8.4 list ↔ Tasks 3,4,8,9,10,5 | Consistent |
| Export sources ↔ DDS tables (time_entries, material_logs, user_cost_rates, leave) | Consistent; materials ownership flagged |
| Roadmap five phases/9 weeks unchanged | Preserved |
| Event-driven model: transactional outbox, at-least-once delivery, idempotent consumers, DLQ/replay | Required across Tasks 1, 11 and all event producers; see §3 |
| Single-tenant data model | `company_settings` singleton; no tenant IDs, tenant middleware, RLS or tenant provisioning; resource-ownership tests remain required |
| Known deviations from overview | Push via `expo-server-sdk` (FCM relayed by Expo); project-less break/general-work segments; presence radar also exposes unverified-working state — all flagged as assumptions |
| Not verified here | No code, environment, DATEV documentation, or legal texts were inspected; nothing was executed |
