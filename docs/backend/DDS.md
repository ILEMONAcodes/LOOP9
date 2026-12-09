# Counted Tech — Database Design Specification

PostgreSQL 16 + PostGIS 3.x. **[M]** mandatory · **[R]** recommended · **[OPEN]** ownership undecided.
Requirements: `PRD.md`. Behaviour and events: `ARCHITECTURE.md`. Schedule: `IMPLEMENTATION_PLAN.md`.
**Single-tenant [DEC]:** no tenant column, tenant-scoped FK, RLS or tenant context exists anywhere. Foreign keys are plain `(parent_id)`.

---

## 1. Conventions (owner: Task 1, Developer 1)

| Topic | Convention |
|---|---|
| Extensions | `postgis`, `btree_gist`, `citext`; IDs app-generated |
| Primary keys | `id uuid` on every table; UUIDv7 generated in app (time-ordered); DB default `gen_random_uuid()` fallback [R] |
| Timestamps | All instants `timestamptz` (UTC) [M]; `created_at`, `updated_at` (trigger) [R] |
| Dates | Calendar dates (`leave`, `period`) are `date` in the company time zone (`company_settings.timezone`) [M] |
| Money/quantity | `numeric(12,2)` EUR; `numeric(12,3)` quantities; never float [M] |
| Enums | `text` + `CHECK` [R] |
| Naming | `snake_case`, plural tables, FK `<entity>_id`, `ix_<table>_<cols>`, `ux_<…>` |
| Soft delete | `deleted_at` only on users, projects, clients, vehicles, material_catalog, chat_rooms [R] |
| Optimistic lock | `version int NOT NULL DEFAULT 1` on mutable aggregates (tasks, leave_requests, projects, users, work_shifts) [R] |
| Migrations | Forward-only, one tool chosen by Dev1 in W1 [M]; each runs on empty DB and previous snapshot in CI [M]; expand/contract for destructive changes [R] |
| Schema ownership | Each table has one owning task; other tasks change it by PR approved by owner + Dev1 (migration order) |
| Test DB | Dockerized `postgis/postgis:16-*`; migrated template DB cloned per worker; factories; no shared mutable state |

## 2. Entity overview

```mermaid
erDiagram
  users ||--o{ refresh_tokens : owns
  users ||--o{ user_devices : registers
  clients ||--o{ projects : "billed for"
  users ||--o{ vehicle_assignments : has
  vehicles ||--o{ vehicle_assignments : assigned
  users ||--o{ user_cost_rates : has
  users ||--o{ work_shifts : works
  work_shifts ||--o{ time_entries : contains
  projects ||--o{ time_entries : "worked on"
  time_entries ||--o| geofence_verifications : "verified by"
  time_entries ||--o{ time_corrections : "corrected via"
  users ||--o{ sync_ledger : "device ops"
  sync_ledger ||--o{ sync_conflicts : may_raise
  projects ||--o{ tasks : has
  tasks ||--o{ task_checklist_items : has
  users ||--o{ tasks : assigned
  users ||--o{ leave_requests : files
  leave_requests ||--o{ leave_day_allocations : occupies
  users ||--o{ leave_balances : has
  leave_balances ||--o{ leave_ledger_entries : affects
  chat_rooms ||--o{ chat_members : has
  users ||--o{ chat_members : joins
  chat_rooms ||--o{ chat_messages : contains
  chat_messages ||--o{ media_attachments : has
  users ||--o{ notifications : receives
  notifications ||--o{ push_deliveries : "sent as"
  users ||--o{ export_jobs : requests
  export_jobs ||--o{ export_files : produces
  users ||--o{ timesheets : monthly
  projects ||--o{ material_logs : consumes
  material_catalog ||--o{ material_logs : referenced
  outbox_events ||--o{ consumed_events : "consumed as"
  outbox_events ||--o{ dead_letter_events : "may fail into"
```

## 3. Company, identity — Task 1 / Task 2

**company_settings** (singleton; `CHECK (id = 1)`; Task 1): `id smallint PK`, `company_name`, `timezone` (IANA, default `Europe/Berlin`), `holiday_region text` (e.g. `DE-BY`), `settings jsonb` (geofence defaults, retention days, `max_shift_hours`, `max_offline_age_days`), `updated_at`.
This replaces any `organizations`/`organization_id` notion. [DEC]

**users**: `id`, `email citext UNIQUE`, `password_hash` (argon2id), `role` CHECK (`owner`,`manager`,`technician`), `first_name`, `last_name`, `personnel_number text NULL UNIQUE` (DATEV [VERIFY]), `status` (`invited`,`active`,`deactivated`), `daily_target_minutes int DEFAULT 480`, `weekly_target_minutes NULL`, `locale`, `last_login_at`, `version`, `deleted_at`. Index `(role, status)`.
**refresh_tokens**: `id`, `user_id`, `token_hash UNIQUE`, `family_id`, `device_id NULL`, `expires_at`, `revoked_at`, `replaced_by`, `created_at`. Reuse of rotated token ⇒ revoke family [R].
**invitations / password_resets**: `id`, `user_id`, `token_hash`, `purpose`, `expires_at`, `used_at`.
**user_devices** (Task 11): `id`, `user_id`, `device_id text` (stable app ID, also used by sync), `platform`, `expo_push_token UNIQUE` (token moves to newest registering user [M]), `app_version`, `is_active`, `invalidated_reason`, `last_seen_at`; `UNIQUE (user_id, device_id)`.

## 4. Master data — Task 3

**clients**: `id`, `name`, `external_ref NULL`, `deleted_at`.
**projects**: `id`, `client_id`, `name`, `code UNIQUE`, `address`, `location geography(Point,4326) NOT NULL`, `geofence_radius_m int NOT NULL CHECK (25..2000)`, `geofence_boundary geography(Polygon,4326) NULL` (reserved), `access_instructions`, `status` (`planned`,`active`,`completed`,`archived`), `version`, `deleted_at`. `GIST(location)` [M]; index `(status)`. Input lat ∈ [−90,90], lon ∈ [−180,180]; stored `ST_MakePoint(lon, lat)` (**lon first**).
**vehicles**: `id`, `plate UNIQUE`, `label`, `deleted_at`. **vehicle_assignments**: `id`, `vehicle_id`, `user_id`, `valid_from date`, `valid_to date NULL`; gist exclusion prevents overlapping assignment per vehicle and per user [R].
**user_cost_rates**: `id`, `user_id`, `labor_rate_per_hour`, `travel_rate_per_hour`, `valid_from`, `valid_to NULL`; no overlapping periods per user.

## 5. Time and location — Task 4 (geofence Task 6, sync Task 7)

**work_shifts**: `id`, `user_id`, `started_at`, `ended_at NULL`, `current_state` (`working`,`driving`,`break`,`stopped`), `state_changed_at`, `work_date date` (company-local date of start), `needs_review bool`, `version` (incremented on every transition; used as `aggregate_seq` of time events).
- **[M]** `UNIQUE (user_id) WHERE ended_at IS NULL` — one open shift per user.
- `idle` is never stored: no open shift = idle. `stopped` = row with `ended_at`; **terminal** (BR-T6); next start inserts a new row.
- Indexes `(work_date)`, `(user_id, started_at DESC)`.

**time_entries** (immutable segments): `id`, `shift_id`, `user_id`, `type` (`work`,`travel`,`break`), `project_id NULL`, `started_at`, `ended_at NULL`, `duration_seconds NULL`, `status` (`active`,`superseded`,`voided`), `supersedes_id NULL`, `is_verified_onsite bool NOT NULL DEFAULT false`, `source` (`online`,`sync`,`correction`), `claimed_started_at NULL`, `sync_op_id NULL`, `created_by`.
- `CHECK (type <> 'travel' OR project_id IS NOT NULL)`; project-less work only as pre-site general work [ASM].
- `CHECK (ended_at IS NULL OR ended_at >= started_at)`; `CHECK (duration_seconds IS NULL OR duration_seconds >= 0)`.
- **[M]** `UNIQUE (user_id) WHERE ended_at IS NULL AND status='active'`.
- **[M]** `EXCLUDE USING gist (user_id WITH =, tstzrange(started_at, COALESCE(ended_at,'infinity'),'[)') WITH &&) WHERE (status='active')`.
- Indexes `(user_id, started_at)`, `(project_id, started_at)`, `(shift_id)`.

**time_corrections**: `id`, `original_entry_id`, `new_entry_id NULL` (NULL = void), `actor_id`, `reason NOT NULL`, `employee_notified_at`, `disputed bool`, `dispute_note`, `created_at`.

**geofence_verifications** (Task 6): `id`, `time_entry_id`, `user_id`, `project_id`, `action` (`clock_in`,`site_arrival`,`site_departure`,`clock_out`), `submitted_location geography(Point,4326) NULL`, `accuracy_m`, `captured_at`, `distance_m`, `radius_m` (snapshot), `outcome` (`inside`,`outside`,`inconclusive_low_accuracy`,`inconclusive_boundary`,`stale_location`,`no_location`), `thresholds jsonb`, `location_purged_at NULL`, `created_at`.
- `UNIQUE (time_entry_id, action)`. The row is written **in the same transaction as the shift/segment it verifies**, referencing the segment created or closed by that transition. It is therefore valid for the very first clock-in: no prior shift row is needed, because the shift and entry are inserted first within that transaction.
- Immutable outcome; coordinates nullable (nulled on purge). Index `(user_id, created_at)`; partial index `(created_at) WHERE submitted_location IS NOT NULL` for purge. **No GIST on `submitted_location`** (no spatial queries over employee locations) [R].

## 6. Offline sync (client operations; separate from internal events) — Task 7

**sync_ledger** (idempotency record of *client operations*, not domain events): `id`, `user_id`, `device_id`, `op_id uuid NOT NULL UNIQUE` (client-generated), `batch_id`, `device_seq bigint`, `op_type`, `entity_key NULL`, `payload jsonb`, `client_ts`, `batch_sent_at`, `server_received_at`, `effective_ts`, `status` (`applied`,`rejected`,`conflict`), `error_code NULL`, `result jsonb`, `processed_at`, `protocol_version`.
- **[M]** Inserted in the same transaction as the business effect (and that effect's outbox rows). `op_id` already present for a different `user_id` ⇒ reject `SYNC_OP_OWNER_MISMATCH`.
- Payload scrubbed 30 days after processing; `op_id` kept ≥ 1 year [R]. Indexes `(user_id, device_seq)`, `(status)`.
- Not written for retryable errors or `skipped_dependency` (client retries).

**sync_conflicts**: `id`, `sync_ledger_id`, `user_id`, `entity_type`, `entity_id`, `conflict_type`, `details jsonb`, `status` (`open`,`resolved`,`dismissed`), `resolved_by`, `resolved_at`.

## 7. Tasks — Task 8

**tasks**: `id`, `project_id`, `title`, `description`, `priority` (`low`,`normal`,`high`,`urgent`), `status` (`open`,`in_progress`,`done`,`cancelled`), `assignee_id NULL`, `due_date NULL`, `access_instructions`, `created_by`, `started_at`, `completed_at`, `version`. Indexes `(assignee_id, status)`, `(project_id)`.
**task_checklist_items**: `id`, `task_id`, `position`, `label`, `is_done`, `done_at`, `done_by`; `UNIQUE (task_id, position)`.
**task_events** (history) [R]: `id`, `task_id`, `from_status`, `to_status`, `actor_id`, `at`, `via` (`online`,`sync`).

## 8. Leave — Task 9

**leave_requests**: `id`, `user_id`, `type` (`vacation`,`overtime_compensation`,`sick`), `start_date`, `end_date`, `first_day_part` (`full`,`am`,`pm`), `last_day_part` (`full`,`am`,`pm`), `days_requested numeric(4,1)`, `status` (`pending`,`approved`,`rejected`,`cancelled`), `reason`, `decided_by`, `decided_at`, `decision_note`, `client_request_id uuid NULL UNIQUE`, `version`.
- `CHECK (end_date >= start_date)`.
- `CHECK (start_date <> end_date OR first_day_part = last_day_part)` (single day: one part).
- `CHECK (start_date = end_date OR (first_day_part IN ('full','pm') AND last_day_part IN ('full','am')))` (multi-day: first day may start at midday, last day may end at midday).
- **No request-level date-range exclusion.** A date-range overlap rule would forbid a morning half and an afternoon half on the same date, so overlap is enforced on allocations below.

**leave_day_allocations** (the half-day-correct conflict model): `id`, `leave_request_id`, `user_id`, `day date`, `part` CHECK (`full`,`am`,`pm`), `slot int4range GENERATED ALWAYS AS (CASE part WHEN 'am' THEN int4range(0,1) WHEN 'pm' THEN int4range(1,2) ELSE int4range(0,2) END) STORED`, `released_at NULL`, `created_at`.
- **[M]** `EXCLUDE USING gist (user_id WITH =, day WITH =, slot WITH &&) WHERE (released_at IS NULL)`.
  - `am` [0,1) and `pm` [1,2) do not overlap ⇒ both allowed on one date.
  - `am`+`am` or `pm`+`pm` overlap ⇒ rejected. `full` [0,2) overlaps both halves ⇒ rejected in either order.
- Rows are created at request time for working days only (Mon–Fri minus `public_holidays`): middle days `full`; first/last day by `first_day_part`/`last_day_part`. `days_requested = Σ (1.0 full, 0.5 half)`. Pending and approved requests hold allocations; reject/cancel sets `released_at`.
- Index `(user_id, day)`, `(leave_request_id)`. Exclusion violation maps to `409 LEAVE_OVERLAP`.

**leave_balances**: `id`, `user_id`, `type`, `year`, `entitled_days numeric(5,1)`, cached `reserved_days`, `used_days`; `UNIQUE (user_id, type, year)`. Row is the lock target [M].
**leave_ledger_entries** (append-only): `id`, `balance_id`, `leave_request_id NULL`, `kind` (`entitlement`,`reservation`,`consumption`,`release`,`adjustment`), `days`, `actor_id`, `note`, `created_at`.
**public_holidays**: `id`, `region`, `date`, `name`; `UNIQUE (region, date)`.

## 9. Chat and media — Task 10 (group creation facade: Task 3)

**chat_rooms**: `id`, `type` (`direct`,`group`), `name NULL`, `project_id NULL`, `dm_key NULL UNIQUE` (sorted `userA:userB`), `last_seq bigint NOT NULL DEFAULT 0`, `created_by`, `deleted_at`.
**chat_members**: `PK (room_id, user_id)`, `role` (`member`,`moderator`), `joined_at`, `left_at NULL`, **`last_read_seq bigint NOT NULL DEFAULT 0`**, `last_read_at NULL`.
- **Canonical read state [DEC]:** `last_read_seq` only. There is **no** `last_read_message_id` column anywhere. A message with `seq = s` is read by member M iff `s <= M.last_read_seq`. Updates are monotonic: `UPDATE … SET last_read_seq = GREATEST(last_read_seq, :n), last_read_at = now() WHERE room_id AND user_id AND :n <= (SELECT last_seq FROM chat_rooms …)`. No per-message receipt rows.
**chat_messages**: `id` (UUIDv7), `room_id`, `sender_id`, `client_message_id uuid`, `body text (≤4000)`, `seq bigint NOT NULL`, `created_at`, `deleted_at` (moderation). `UNIQUE (room_id, seq)`, `UNIQUE (room_id, sender_id, client_message_id)` [M]; index `(room_id, seq DESC)`. `seq` allocated by `UPDATE chat_rooms SET last_seq = last_seq + 1 … RETURNING last_seq` inside the send transaction.
**media_attachments**: `id`, `uploader_id`, `message_id NULL`, `room_id`, `storage_key`, `bucket`, `content_type`, `size_bytes`, `sha256 NULL`, `status` (`pending`,`ready`,`rejected`,`deleted`), `width`, `height`, `expires_pending_at`, `created_at`; `UNIQUE (bucket, storage_key)`. Keys `chat/{room_id}/{uuid}`; never user filenames.

## 10. Event infrastructure (outbox, inbox, dead letters)

Owner: table + `OutboxService.append()` in Task 1 (Dev1); publisher, consumer framework, DLQ and replay in Task 11 (Dev3). Event *definitions* are owned by each producing module's task.

**outbox_events** [M]: `id uuid PK` (= `event_id`, UUIDv7), `event_type text`, `event_version smallint`, `occurred_at timestamptz`, `aggregate_type`, `aggregate_id uuid`, `aggregate_seq bigint NULL`, `actor_id NULL`, `actor_role NULL`, `source` (`api`,`sync`,`job`,`system`), `correlation_id uuid`, `causation_id uuid NULL`, `payload jsonb`, `created_at`, `published_at NULL`, `publish_attempts int DEFAULT 0`, `last_error NULL`.
- Written **inside the producer's business transaction** [M]; commit makes both visible, rollback removes both.
- Partial index `(created_at) WHERE published_at IS NULL`; index `(aggregate_type, aggregate_id, aggregate_seq)`.
- Payload holds ids and non-sensitive facts only: never coordinates, message bodies, tokens, password data [M].
- Published rows purged after 14 days [R].

**consumed_events** (consumer inbox, idempotency) [M]: `PK (consumer text, event_id uuid)`, `processed_at`. Inserted in the **same transaction as the consumer's database effects**; unique violation ⇒ already processed, ack and skip. Retained ≥ 30 days (longer than outbox retention).

**dead_letter_events**: `id`, `consumer`, `event_id`, `event_type`, `error`, `attempts`, `failed_at`, `status` (`open`,`replayed`,`discarded`), `replayed_at`, `replayed_by`. Event body is read from `outbox_events` (kept until the DLQ row is closed; purge skips events referenced by open DLQ rows).

**Redis/BullMQ** is transport and retry state only. Losing Redis loses no business fact: unpublished outbox rows remain; consumers dedupe via `consumed_events`.

## 11. Notifications — Task 11

**notifications**: `id`, `user_id`, `type`, `title`, `body`, `data jsonb` (ids only), `dedupe_key`, `created_at`, `read_at NULL`; **[M]** `UNIQUE (user_id, dedupe_key)`.
**push_deliveries**: `id`, `notification_id`, `device_id`, `expo_ticket_id`, `status` (`queued`,`submitted`,`ticket_error`,`receipt_ok`,`receipt_error`,`device_invalid`), `error_code`, `attempts`, `next_retry_at`, `submitted_at`, `receipt_checked_at`. `receipt_ok` = handed to FCM/APNs, not user receipt. A sweeper re-enqueues `queued` rows older than 2 minutes, so a lost enqueue is recovered.

## 12. Materials — **OWNER OPEN** (PRD Q2)

Contract preserved; no developer assigned; implementation unscheduled until the decision is made.
**material_catalog**: `id`, `sku UNIQUE`, `name`, `unit`, `unit_cost`, `unit_price`, `stock_quantity` (negative allowed + flagged [R]), `deleted_at`.
**material_logs**: `id`, `project_id`, `user_id`, `material_id`, `quantity CHECK (>0)`, `unit_cost_snapshot`, `unit_price_snapshot`, `logged_at`, `time_entry_id NULL`, `client_op_id uuid UNIQUE` (= sync `op_id` or client id), `status` (`active`,`voided`). Stock decrement in the same transaction as insert; row lock on catalog row.
Dependencies kept: Task 5 `MaterialCostRow` source; Task 7 `material.log_create` handler slot; event `material.logged` (§ Architecture 5) with owner open. Snapshots keep history stable.

## 13. Exports and audit

**export_jobs** (Task 5): `id`, `requested_by`, `type` (`datev_lodas`,`datev_lug`,`timesheet_pdf`,`jobcost_csv`), `params jsonb`, `period_start`, `period_end`, `status` (`queued`,`running`,`succeeded`,`failed`,`cancelled`), `format_version`, `source_snapshot_hash`, `warnings jsonb`, `error_code`, `error_detail`, `attempts`, `created_at`, `started_at`, `finished_at`. Index `(type, created_at DESC)`.
**export_files**: `id`, `export_job_id`, `storage_key`, `file_name`, `content_type`, `size_bytes`, `sha256`, `created_at`.
**timesheets**: `id`, `user_id`, `period_month date`, `status` (`draft`,`generated`,`employee_confirmed`,`finalized`,`superseded`), `revision`, `export_file_id`, `document_sha256`, `generated_at`, `employee_confirmed_at`, `finalized_by`, `finalized_at`, `supersedes_id`; `UNIQUE (user_id, period_month, revision)`.
**audit_log** (append-only; convention owner Task 2): `id`, `actor_id NULL`, `actor_role`, `action` (`entity.verb`), `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `reason`, `correlation_id`, `ip inet`, `at`. App DB role has `INSERT, SELECT` only **[M]**; read limited to owner; allowlisted fields only — no passwords, tokens, coordinates, message bodies **[M]**. Indexes `(at DESC)`, `(entity_type, entity_id)`. Audit is written **synchronously in the business transaction**, not via events.

## 14. Authorization data boundaries (single-tenant)

1. Role (`users.role`) via guards. 2. Resource ownership: `user_id` on time, leave, devices, material logs; `assignee_id` on tasks; `chat_members` for chat. 3. Services never expose a repository method that returns another user's records without a policy check. No tenant filter exists or is needed.

## 15. Transactions and concurrency

| Operation | Mechanism |
|---|---|
| Time transition (incl. first clock-in) | One tx: `pg_advisory_xact_lock(hash(user_id))` (covers the no-open-shift case) → load open shift `FOR UPDATE` if any → validate → evaluate geofence (read-only) → insert shift (start) / close and open segments → insert verification → audit + outbox rows. Constraints are the backstop. |
| Sync operation | Per-operation tx: insert `sync_ledger` (unique ⇒ duplicate) + business effect + audit + outbox |
| Leave request | Lock `leave_balances` row `FOR UPDATE`; insert allocations (exclusion enforces half-day rules); ledger insert |
| Task status | `UPDATE … WHERE id AND version` |
| Chat send | Unique `client_message_id`; `last_seq` allocation in tx |
| Chat read | Monotonic `GREATEST` update |
| Outbox publish | `SELECT … WHERE published_at IS NULL ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT n` |
| Consumer | Inbox insert + effects in one tx |
Isolation `READ COMMITTED` with explicit locks; retry `40001/40P01` up to 3 times [R].

## 16. Retention

| Data | Default [ASM, VERIFY] |
|---|---|
| Raw coordinates | 90 days, then NULL + `location_purged_at`; outcome and distance kept |
| Time entries, corrections, shifts, leave, tasks, audit | ≥ 24 months |
| `sync_ledger` payload | 30 days; `op_id` ≥ 1 year |
| Outbox published / inbox / DLQ closed | 14 / 30 / 90 days |
| Chat, media | configurable (24 months); deletion = soft + object removal |
| Exports | 12 months; finalized timesheets follow timesheet retention |
| Push tokens | invalidated on `DeviceNotRegistered`/logout; purge inactive > 90 days |

## 17. Index / PostGIS summary

| Purpose | Definition |
|---|---|
| Geofence | `GIST(projects.location)`; `ST_Distance(location, point::geography)` |
| Open shift | partial unique `(user_id) WHERE ended_at IS NULL` |
| Overlap guards | gist exclusion on `time_entries` (time) and `leave_day_allocations` (user, day, slot) |
| Idempotency | unique `sync_ledger.op_id`; `chat_messages (room_id, sender_id, client_message_id)`; `notifications (user_id, dedupe_key)`; `consumed_events (consumer, event_id)`; `outbox_events.id` |
| Outbox backlog | partial index on unpublished |
