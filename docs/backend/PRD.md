# Counted Tech — Product Requirements Document (Backend)

| | |
|---|---|
| Status | Draft for team review (planning only; nothing implemented or verified) |
| Scope | Backend: NestJS API, PostgreSQL/PostGIS, Redis + BullMQ, Socket.IO. Mobile and web UIs are consumers only. |
| Sources | *Counted Tech Project Overview* (4 pages), the planning brief and its confirmed decisions |
| Companion docs | `DDS.md` (data) · `ARCHITECTURE.md` (design, events, APIs) · `IMPLEMENTATION_PLAN.md` (tasks, schedule, testing) |

Labels: **[REQ]** stated in the overview/brief · **[DEC]** confirmed decision from the brief · **[ASM]** reversible planning assumption · **[VERIFY]** must be confirmed externally · **[OPEN]** unresolved, owner decision required.

---

## 1. Objectives

Counted Tech replaces paper time recording for German/DACH trade and field-service firms. One backend serves a technician mobile app and an office web portal.

| # | Objective | MVP outcome measure |
|---|---|---|
| O1 | Record every working hour accurately, incl. travel and breaks [REQ] | Every shift has a complete, auditable chain of transitions |
| O2 | Offline first [REQ] | A day of offline actions syncs with zero duplicates and zero lost operations |
| O3 | Privacy-respecting presence verification [REQ] | Location exists only inside clock-in/out/site transitions; no background tracking |
| O4 | Honest job costing [REQ] | Labor, travel and material never merged in any export |
| O5 | Month-end exports importable without edits [REQ] | DATEV files (verification external), signable PDF timesheets, job-costing CSV |
| O6 | Real-time office awareness [REQ] | Live presence radar, push notifications, chat |
| O7 | Reliable internal processing [DEC] | No business change is committed without its events; no event is lost; duplicate delivery is harmless |

The overview names offline sync, privacy-respecting geofencing and exports as the hardest parts; they carry the strictest acceptance criteria.

## 2. Confirmed decisions and reconciliation

| Topic | Decision |
|---|---|
| Architecture [DEC] | Event-driven modular monolith: PostgreSQL is the authoritative state; transactional outbox; Redis + BullMQ for async processing; Socket.IO for real time. No other broker. At-least-once delivery with idempotent consumers. |
| Tenancy [DEC] | **Single-tenant.** One company, one deployment. No tenant keys, scoping, middleware, RLS or provisioning. Authentication, RBAC, ownership rules, chat membership and audit remain fully enforced. |
| Push | Overview says "FCM with Expo"; backend uses `expo-server-sdk` (Expo relays to FCM/APNs). [ASM] |
| Time entry ↔ project | Overview: "always links a user to a project." Break segments and the pre-site start-of-day work segment may be project-less. [ASM] |
| Materials [OPEN] | Overview requires catalog, logs, stock deduction, invoice lines; none of the 11 backend tasks covers them. **Ownership is an open stakeholder/team decision.** Requirements and dependencies are preserved (§5, §10); nothing is assigned, removed or deferred. |
| Exports | DATEV, PDF, CSV delivered as on-demand async jobs for any period. [ASM] |

## 3. Roles [REQ roles; ASM scoping]

| Role | Surface | Workflows |
|---|---|---|
| Owner (`owner`) | Web | All manager abilities plus company settings, user/vehicle management, role changes, payroll + DATEV exports, audit log |
| Manager (`manager`) | Web | Projects, tasks/checklists, timesheet review and corrections, leave approval, chat moderation, presence radar, job-cost and PDF exports |
| Technician (`technician`) | Mobile | Own time tracking, own tasks, material logs, own leave, chat, own profile |

Permission detail: `ARCHITECTURE.md` §9.

## 4. Scope

**In scope (all 11 backend tasks):** auth/RBAC; admin; time-tracking state machine; geofence verification; offline batch sync; tasks/checklists; leave; chat + media; push notifications; exports; presence read model; event/outbox infrastructure (delivered inside Tasks 1 and 11, see plan).

**Exclusions:** any UI; continuous/background location, location history, "where is X" lookups; payroll calculation; qualified e-signatures; invoicing engine; MFA/SSO/self-sign-up; complex employment policies (carry-over, surcharges, shift planning); message edit/delete by end users, voice/video, search; **multi-tenancy of any kind**; additional message brokers.

## 5. Functional requirements

| ID | Requirement | Task | Pri |
|---|---|---|---|
| FR-AUTH-1 | Email/password login; short-lived access token; rotating refresh; logout revokes | 2 | Must |
| FR-AUTH-2 | RBAC with resource-level checks (own records, assignment, membership) | 2 | Must |
| FR-ADM-1 | Owners/managers create, edit, deactivate employees; role, vehicle | 3 | Must |
| FR-ADM-2 | Projects with coordinates and geofence radius | 3 | Must |
| FR-ADM-3 | Create group chat rooms and manage members | 3 (+10) | Must |
| FR-ADM-4 | Vehicles and assignments | 3 | Should |
| FR-ADM-5 | Audit-log query (owner) | 3 | Must |
| FR-TIME-1 | States `idle→working→driving→break→stopped`, validated transitions; `stopped` is terminal for a shift | 4 | Must |
| FR-TIME-2 | **Initial clock-in is one authoritative command**: validates, evaluates geofence, creates shift + first segment, persists, emits events | 4 (+6) | Must |
| FR-TIME-3 | Durations computed at segment stop; travel stored separately from on-site work | 4 | Must |
| FR-TIME-4 | Manager corrections with reason; originals preserved | 4 | Must |
| FR-TIME-5 | Live presence: `on_site_verified`, `driving`, `on_leave`, `off_duty` | 4 | Must |
| FR-GEO-1 | Project location + radius in PostGIS; verify at clock-in on site | 6 | Must |
| FR-GEO-2 | Location accepted only inside the permitted transitions (clock-in, site arrival, site departure, clock-out); never standalone | 6 (+4) | Must |
| FR-GEO-3 | Outcome (`inside`, `outside`, `inconclusive_*`, `stale_location`, `no_location`) linked to the time entry | 6 | Must |
| FR-SYNC-1 | `POST /api/v1/sync/batch`: idempotent, per-operation results | 7 | Must |
| FR-SYNC-2 | Client operations validated and converted into authoritative state changes via domain services; domain-specific conflicts | 7 | Must |
| FR-TASK-1/2 | Checklist tasks: create, assign, reassign; technician updates status and checklist | 8 | Must |
| FR-LEAVE-1 | Request vacation / overtime compensation / sick leave; **full day, morning half, afternoon half** | 9 | Must |
| FR-LEAVE-2 | Approve/reject with balance visible; cancel; push to requester | 9 (+11) | Must |
| FR-LEAVE-3 | Balances and half-day allocations correct under concurrency | 9 | Must |
| FR-CHAT-1 | DMs and group channels, persisted, real time | 10 | Must |
| FR-CHAT-2 | Read receipts, one canonical representation: per-member `last_read_seq` | 10 | Must |
| FR-CHAT-3 | Photo attachments with access control | 10 | Must |
| FR-PUSH-1 | Device-token lifecycle; Expo push for defined triggers | 11 | Must |
| FR-EVT-1 | State changes publish domain events through a transactional outbox | 1, 11 + producers | Must |
| FR-EVT-2 | Consumers are idempotent; retries, dead-letter and replay supported | 11 + consumers | Must |
| FR-EXP-1 | DATEV exports for LODAS and Lohn und Gehalt | 5 | Must ([VERIFY]) |
| FR-EXP-2 | Signable monthly PDF timesheet per employee | 5 | Must |
| FR-EXP-3 | Job-costing CSV: labor, travel, material separate | 5 | Must |
| FR-EXP-4 | Exports are async jobs with status, versioning, audit | 5 | Must |
| FR-MAT-1 | Material catalog (manager), logs against active job, stock decrement, invoice-ready lines | **OPEN owner** | Should |

## 6. Non-functional requirements

| ID | Requirement | Target (recommended) |
|---|---|---|
| NFR-1 | Availability: restartable stateless API; workers separate process | 99.5% monthly (confirm) |
| NFR-2 | p95 REST read < 300 ms; transition write < 500 ms; sync batch of 100 ops < 5 s | |
| NFR-3 | Durability: PITR backups, tested restore | RPO ≤ 15 min, RTO ≤ 4 h |
| NFR-4 | Scale: horizontal API; Socket.IO via Redis adapter | ≤ 500 users |
| NFR-5 | EU region for DB, Redis, object storage [ASM] | Mandatory |
| NFR-6 | Observability: structured logs, correlation IDs through events and jobs, queue/outbox metrics | `ARCHITECTURE.md` §13 |
| NFR-7 | Testability: reproducible integration DB and Redis; CI gates | Plan §8 |
| NFR-8 | Time correctness: UTC `timestamptz`; company-local day boundaries | Mandatory |
| NFR-9 | Event delivery: outbox → consumer p95 < 5 s under normal load; outbox backlog alert | Recommended |

## 7. Business rules

| ID | Rule |
|---|---|
| BR-T1 | A user has at most one open shift and one open segment. |
| BR-T2 | Server times are authoritative; client time kept as claimed time. |
| BR-T3 | Breaks are separate `break` segments; paid/unpaid is a policy outside the backend. [ASM] |
| BR-T4 | Driving is `travel`, never on-site labor. |
| BR-T5 | Corrections supersede with reason, actor, timestamp; history never deleted. |
| BR-T6 | `stopped` ends a shift permanently; later work creates a new shift. |
| BR-G1 | `is_verified_onsite = true` only for outcome `inside`; other outcomes never block clocking in. [ASM] |
| BR-G2 | Location is accepted only as part of a permitted transition command. Where a location accompanies any other transition, the command is rejected and nothing is stored. Permission is derived from the transition itself, **not** from a pre-existing open shift, so the first clock-in qualifies. |
| BR-L1 | Leave counts working days (Mon–Fri) minus public holidays; allocation unit is a half-day. [ASM] |
| BR-L2 | Pending vacation/overtime requests reserve balance; approval consumes; reject/cancel releases; sick leave needs no balance. |
| BR-L3 | Per user and calendar day, allocations may be: one full day, or one morning half, or one afternoon half, or morning + afternoon. Same-half duplicates and full + any half are forbidden. |
| BR-K1 | Task status follows the task state machine; technicians change only their assigned tasks. |
| BR-X1 | Exports label each cost bucket separately; missing rates warn, never zero. |
| BR-C1 | Chat is visible only to room members, enforced on every REST and socket operation. |
| BR-C2 | Read state is the member's `last_read_seq` high-water mark only; it never decreases. |
| BR-E1 | A committed state change and its domain events commit atomically or not at all; consumers must tolerate duplicate and out-of-order delivery. |
| BR-M1 | Material logs are facts; stock may go negative with a flag. **[OPEN owner]** |

## 8. Acceptance criteria

**Time and geofencing**
- AC-T1: `idle` → `working` creates shift + work segment; `break` from `idle` returns `409 TIME_INVALID_TRANSITION` with allowed targets.
- AC-T2: 20 concurrent identical transition requests yield one new segment; others `duplicate` or `409`.
- AC-T3: Segment stop sets `duration_seconds = ended_at − started_at`; segments of a shift have no gaps or overlaps.
- AC-T4: Correction keeps the original (`superseded`) and audits the reason.
- AC-T5: After `stopped`, a new start creates a new shift row; the old shift is unchanged.
- AC-G1: Initial clock-in with no open shift, project 150 m radius, accuracy 20 m, 100 m away ⇒ in one transaction: shift, work segment, verification `inside`, `is_verified_onsite=true`, events emitted.
- AC-G2: Accuracy 150 m ⇒ `inconclusive_low_accuracy`; shift and segment still created; flag false.
- AC-G3: Location sent with `start_break`/`start_travel`/`end_break` ⇒ `422 GEO_LOCATION_NOT_PERMITTED`; no shift, segment or coordinates persisted (DB assertion).
- AC-G4: No endpoint returns raw coordinates outside the verification-detail endpoint (owner/manager, audited).
- AC-G5: If persistence fails after geofence evaluation, no verification row, shift or event remains.

**Offline sync**
- AC-S1: Replaying a batch 5× gives identical business state; results `applied` once, then `duplicate`.
- AC-S2: One invalid operation: others succeed; invalid reported `rejected`; dependents `skipped_dependency`.
- AC-S3: Connection killed mid-response → resend → no duplicate time entries, leave requests or messages.
- AC-S4: Client clock 2 h fast never yields future-dated entries.
- AC-S5: A sync operation produces normal domain events (with `source='sync'`, `causation_id` = operation ID); the client operation itself is never published as a domain event.

**Leave**
- AC-L1: Two concurrent requests exceeding balance: exactly one accepted.
- AC-L2: Approve once even under retry/double-click.
- AC-L3: Morning-half and afternoon-half on the same date (different requests) are both accepted.
- AC-L4: Two morning halves on the same date: second rejected `LEAVE_OVERLAP`. Full day + any half: rejected, in either order, also under concurrency.
- AC-L5: A multi-day request with afternoon-only first day and morning-only last day computes days correctly across weekends and holidays.

**Chat**
- AC-C1: `read` with `up_to_seq` lower than the stored mark leaves it unchanged; higher advances it; replays are no-ops.
- AC-C2: Non-members cannot join, send, read, receive history or download media (REST and socket).
- AC-C3: Reconnect catch-up by `after_seq` returns every missed message once.

**Events**
- AC-V1: A forced failure after the domain write rolls back the outbox row too; a committed change always has its outbox row.
- AC-V2: Delivering the same event 3× to a consumer yields one effect (notification, projection, export job).
- AC-V3: A permanently failing consumer is retried with backoff, then recorded as dead-letter, without blocking other events; replay reprocesses it once.
- AC-V4: Publisher crash between enqueue and marking published causes at most a duplicate delivery, never a loss.
- AC-V5: Out-of-order delivery of `time.state.changed` for one user leaves presence correct.

**Exports**
- AC-E1: Job-costing CSV reconciles with source data to the cent/second for seeded data.
- AC-E2: PDF lists every active segment; corrected entries marked; open entries "incomplete".
- AC-E3: DATEV files pass the payroll provider's import validation before Phase 5 sign-off **[VERIFY]**.

**Security**
- AC-X1: For every route, a table-driven test proves each role is allowed or denied exactly as the permission matrix says, with own-vs-other resource variants (technician A vs technician B).
- AC-X2: Technician cannot read others' time entries, leave, or non-member chat rooms; no route lacks a policy.

## 9. Security, privacy, compliance

- Engineering safeguards: `ARCHITECTURE.md` §9–10 (least-privilege RBAC, ownership checks, validation, hashed credentials, signed short-lived media URLs, audit, rate limiting).
- Privacy by design [REQ]: location only in clock-in/out/site transitions; raw coordinates kept a short configurable period (default 90 days [ASM]); access by owner/manager only and logged; coordinates never in logs, events, or audit snapshots.
- No legal compliance is claimed. **[VERIFY]** with counsel/DPO: working-time record content and retention, DPIA and works-council involvement for geofencing, employee information duties, payroll retention.

## 10. Assumptions

| ID | Assumption |
|---|---|
| A1 | One company; `company_settings` singleton holds time zone (default `Europe/Berlin`), holiday region, thresholds. |
| A2 | Instants UTC; day/month boundaries in company time zone. |
| A3 | Geofence defaults: radius from project (default 150 m, 25–2000 m); max accuracy 100 m; location age ≤ 120 s; configurable. |
| A4 | Auth: JWT access 15 min + opaque rotating refresh 30 days; invitation onboarding. |
| A5 | One assignee per task. |
| A6 | Retention: coordinates 90 days; time/leave/audit ≥ 24 months [VERIFY]. |
| A7 | Signature = employee confirmation + manager finalization + document hash; no legal validity claimed. |
| A8 | Object storage is S3-compatible, EU. |
| A9 | Events carry ids/refs only, never sensitive content. |

## 11. Open decisions (not resolved here)

| ID | Question | Meanwhile |
|---|---|---|
| Q1 | Official DATEV LODAS / Lohn und Gehalt specs, wage-type mapping, personnel numbers, payroll contact | Source contracts, pipeline, PDF, CSV proceed; DATEV adapter pluggable |
| **Q2** | **Who owns Materials (catalog, logs, stock, invoice lines)? [OPEN]** | Schema and event/sync/export contracts defined as *unowned*; implementation not scheduled; job-cost exports emit warning `EXPORT_MATERIALS_UNAVAILABLE` for the material bucket until a source exists; material sync operations stay queued on the device (retryable), never dropped |
| Q3 | Legal treatment of travel time and breaks | Capture separately; exports expose raw buckets |
| Q4 | Leave policy (entitlement source, carry-over, sick certificates) | Ledger supports adjustments |
| Q5 | DPO/works-council sign-off on geofencing and retention | Minimal collection; configurable |
| Q6 | Is `radar_category` for unverified working/break shown in the UI? | API returns state + verified flag + category |
