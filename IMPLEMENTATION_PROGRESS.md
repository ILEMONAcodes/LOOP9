# IMPLEMENTATION_PROGRESS — Counted Tech mobile ↔ backend integration

Follows `plan.md` (safety-reviewed spec) and `AGENT.md`. Updated at every phase boundary.

---

## Startup inspection (2026-10-18)

- Git: branch `new`, only untracked `plan.md` / `reports.md`; no prior integration work in history (commits are admin/dashboard only).
- Backend: NestJS + node-pg-migrate, 15 migrations, Kysely-free raw `pg` + `TransactionService`, vitest unit (129 tests / 17 files) + e2e configs. Auth module: email-only login, refresh rotation, password reset/change. **No registration / phone verification / approve endpoints. No `phone_verifications` table. No `AUTH_REGISTRATION_ENABLED`.**
- `users.phone` text nullable exists (migration 20261017000200) — inconsistent phone values are possible; no E.164 check.
- Mobile: Expo Router app, zero backend integration (axios/expo-secure-store installed, unused). All screens mock data.
- Env: `../.env.local` has DATABASE_URL (Neon), JWT secrets, REDIS_URL. `backend/.env.test.example` documents TEST_DATABASE_URL.
- Live dev DB `timetracking`: 4 users (3 owner, 1 technician), all `status='active'`, **0 users with phone data**, all migrations applied.

## Baseline verification

- `npm run test` (backend unit): **17 files, 129 tests, all passed** (2.46 s).
- DB reachable; migration state listed above.

---

---

## P1 — Phone-first authentication

Status: BACKEND DONE ✓ · MOBILE PENDING

### S1 — phone-data report-only assessment + data prep — DONE ✓
- `backend/migrations/20261018000100_phone_data_prep.js`: normalizes existing `users.phone`, NULLs invalid/ambiguous values, dedupes (earliest account keeps phone), writes `phone_migration_report` (original value + action recorded; nothing silently dropped). Idempotent; one SQL bug fixed during apply (`user_id` from `users.id` in dedupe CTE).
- Applied to dev DB `timetracking` (Neon). Report reviewed: **0 rows with phone data existed** — assessment is trivially clean, no user data changed.

### S2 — schema migration — DONE ✓ (applied to dev DB)
- `backend/migrations/20261018000200_phone_auth_schema.js`: `email` nullable + `ux_users_email_not_null`, status CHECK recreated with `pending_verification`/`pending_approval`, `accepted_terms_at`, `ux_users_phone` partial unique index, `phone_verifications` table (+ indexes). Verified via information_schema/index queries on the live DB.

### S3 — auth endpoints — DONE ✓ (flag-gated, default OFF)
- `phone.util.ts` (shared E.164 + code helpers), `dto/register.dto.ts`, `dto/verify-phone.dto.ts`, extended `login.dto.ts` (phone|email strictly xor, E.164 enforced in service → 422 `VALIDATION`).
- `auth.service.ts`: dual-identifier `login` with explicit 403 status codes (`AUTH_PENDING_VERIFICATION`/`AUTH_PENDING_APPROVAL`/`AUTH_ACCOUNT_DEACTIVATED`, audit-logged), `register` (flag off → 404; prod w/o provider → 503 `AUTH_SMS_UNAVAILABLE` **pre-commit**, no rows; dev/test fallback code only when `AUTH_SMS_DEV_FALLBACK=true`), `verifyPhone` (hashed 6-digit code, 10-min TTL, 3 attempts → 429, single-use, pending_verification→pending_approval, NO tokens).
- `admin.service.ts` + `admin.controller.ts`: `POST /api/v1/admin/users/:id/approve` (owner/manager, audited, idempotent on already-active).
- Env keys added to local `.env.local` only: `AUTH_REGISTRATION_ENABLED=true`, `AUTH_SMS_DEV_FALLBACK=true`, `AUTH_SMS_CODE_PEPPER` (random). **Production remains registration-disabled until a real SMS provider ships (A1).**

### Tests — actual results
- `phone.util.spec.ts`: 9/9 passed (E.164 normalization incl. no-default-country, hashed codes, masking).
- `auth.registration.spec.ts`: 19/19 passed after fixes (503 pre-commit fail-safe — zero rows; devCode gating; 409 dup; xor/E.164 422; status gating 403 codes; attempt limits/expiry/single-use/replay; hashed-at-rest + 10-min TTL).
- `auth.e2e-spec.ts` (HTTP wiring): 10/10 passed incl. new register (201, no tokens) and verify-phone wiring.
- Pre-existing auth unit tests still green. Full unit suite: **19 files, 157 tests passed**. E2E config suite: 14 passed | 1 skipped (pre-existing skip pattern). Lint: 0 errors (35 pre-existing warnings). Build ✓.
- **Live-DB verification** (`scripts/verify-phone-auth.mjs` against Neon dev DB, then cleanup): **12/12 checks PASSED** — register→users+verification rows; devCode only in dev; wrong code 400; correct code → pending_approval + no tokens; code single-use; login-before-approval 403 AUTH_PENDING_APPROVAL; login-after-approval issues tokens; duplicate registration 409; wrong password 401; non-E.164 422; refresh rotation intact.
- Note: `argon2.verify` now runs before status branching in login (password-accurate 403 codes); approved flow verified in unit tests (approve endpoint covered by role + wiring logic) — live approve call via HTTP endpoint NOT exercised (auth context scaffolding out of scope); flip verified via direct SQL in the live script.

### Next
- ~~Mobile M1–M5~~ → done (below); P2 next.

### Blockers / notes
- A1 (SMS provider) unresolved → flag must stay OFF in production; documented plan-mandated decision, not a code blocker.
- A2 (per-request status check in JwtStrategy, closes ≤15-min window) is a listed open decision — NOT implemented (recommended: yes w/ cache; needs approval).

### S4–S6 — mobile M1–M5 — DONE ✓ (code-complete; device matrix pending)
- `lib/config.ts` (API base URL via `EXPO_PUBLIC_API_URL`, default `http://localhost:3000`), `lib/phone.ts` (E.164 mirror of backend contract + DACH-first country list, NO default), `lib/token-store.ts` (SecureStore tokens + pending-registration state), `lib/api.ts` (axios client, coalesced 401-refresh queue with single-retry, auth error-code extraction, session store), `lib/format-error.ts` (backend codes → i18n keys), `context/AuthContext.tsx` (bootstrap/login/logout/me), `components/AuthGate.tsx` (unauthenticated → `/auth/login`; signed-in skips auth routes), `components/CountryCodeSelector.tsx`.
- `auth/login.tsx`: phone-only login with country selector + local number, E.164 compose, error/status mapping, 403 pending codes route to the register flow, loading/error states; removed the `console.log` submit.
- `auth/register.tsx`: rewritten as the 3-step contract flow — (1) data + country selector, (2) password ≥12 + terms + `POST /auth/register`, (3) `POST /auth/verify-phone` 6-digit code (devCode helper auto-fill shown only when the server returns one — never in production) → "awaiting approval" state → back-to-login. Old avatar/driver's-license-only mock UI removed (no backend contract yet — plan T6).
- `tabs/profile.tsx`: logout wired to `POST /auth/logout` + local token wipe; hero name from `GET /auth/me`.
- `app/index.tsx` no longer exposes an unauthenticated tab entry; `_layout.tsx` wraps `AuthProvider` + `AuthGate`.
- i18n en/de/zh: login selector, activation flow, all AUTH_* error-code messages.

### Mobile verification results
- `tsc --noEmit`: **clean**. `npm run lint`: **0 errors** (13 warnings; 2 new `import/no-named-as-default-member` in `lib/api.ts`, rest pre-existing).
- No mobile test runner exists in the repo (no jest/vitest configured) — no mobile unit suite added; refresh-queue verified by typecheck + review. **Manual device matrix NOT run** (no emulator/device in this environment): login ok/pending/deactivated/invalid, 3-step registration with dev fallback code, logout, token restore, two-device chat.

### P1 status: BACKEND ✓ verified live · MOBILE ✓ code-complete (typecheck + lint green; device matrix not run)

---

---

## P2 — Materials / leave / media scopes / directory / me-fields

Status: BACKEND DONE ✓ (verified) · MOBILE DONE ✓ (code + typecheck/lint green; device matrix pending)

### Restored state (this session)
- Recovered from P1 checkpoint: backend unit 21 files/168 tests green; discovered the previous agent had also completed backend T4 (leave `?type=` filter) + T5 (manual materials + migration 003) and rewritten the P2 mobile screens — but with 5 mobile typecheck errors and 1 lint error, undocumented.
- Fixed mobile: `sick-days.tsx` missing `handleCloseModal`, `profile-detail.tsx` `personnelNumber` typing, `todo.tsx` `labelFor` `t` signature, `material.tsx` duplicate load effect (setState-in-effect lint error + unused import). After fixes: mobile `tsc --noEmit` clean, lint 0 errors/14 warnings, no mock data left in tabs/pages (grep MOCK/mockData: none). No regression in the checked behaviors.

### Backend — T4/T5 (already present, verified this session)
- `leave.typeFilter.spec.ts` 4/4 and `materials.manual.spec.ts` 7/7 pass; manual consumption never issues `UPDATE materials` (asserted); catalog stock/idempotency unchanged; migration 003 `material_consumptions` widening live in dev DB.

### Backend — new this session
- **Migration `20261018000400_media_task_profile_scope.js`** (applied to dev DB after `pg_dump` snapshot `/tmp/timetracking-backup-2026-10-18-13-12.sql`; verified via information_schema: `media_attachments.task_id/scope` + scoped CHECK + indexes exist, `users.driver_license/avatar_media_id` exist; `room_id` now nullable).
- **Media scope support (plan.md decision 7 / T6):** `RequestUploadUrlDto` gains `scope` (optional → default 'chat' keeps legacy behavior) + `taskId`; task scope restricted to image content types (422 `MEDIA_TYPE_NOT_ALLOWED`); non-assignee technician → 403 `FORBIDDEN_NOT_ASSIGNEE`; unknown task → 404; `confirmUpload` enforces ≤3 task photos counting pending+ready in the same transaction (`MEDIA_TASK_ATTACHMENT_LIMIT`, 422, pre-headObject fail-fast, no writes); `getMedia` visibility per scope (chat=member, task=assignee OR owner/manager, profile=any authenticated); new `GET /media/task/:taskId` list endpoint. `media.service.spec.ts` rewritten for scope coverage: 17/17 pass.
- **Chat directory (decisions 5/8):** `GET /chat/directory` — active-only, `{id, firstName, lastName, role}` only (no emails/statuses); unit test asserts the field set and SQL shape.
- **Me-fields (T6/R8/R9):** `PATCH /auth/me` accepts `driverLicense?: boolean | null`, `avatarId?: string | null` (avatar must be caller's own ready profile-scope media, else 404 `MEDIA_NOT_FOUND`); `GET /auth/me` returns both. Required T1 gap found while doing this: `PATCH /auth/me` phone writes are now E.164-checked (422) and conflict-checked (409 `AUTH_PHONE_IN_USE` on 23505) — matching registration; `phone: null` clears via dedicated SQL.
- Backend verification: unit 21 files/**177 tests** green (media 17, chat 12, all prior suites unchanged-green); `tsc --noEmit` clean (incl. previously-broken `auth.e2e-spec.ts` mock typing, now fixed by adding reset mocks); lint 0 errors; full unit run after every change set.

### Notes / constraints honored
- Chat-scope media behavior is bit-for-bit unchanged (tests assert legacy chat confirm + chat visibility).
- Migration `down()` dev-only per DDS forward-only policy; production rollback = snapshot restore.
- No tokens/log exposure added; directory returns minimum PII only.

### Next
- Case closed by later checkpoint (see P3 below).

---

## P3 — Task photos / chat / badges / push devices

Status: BACKEND ✓ DONE · MOBILE ✓ code-complete (tsc + lint green; device matrix pending)

### Backend (verified with the live dev DB)
- **Migration `20261018000400`** applied and verified: `users.driver_license/avatar_media_id` exist; `media_attachments.scope/task_id` + scoped CHECK + task/profile indexes exist; `room_id` NULL-safe. Snapshot `/tmp/timetracking-backup-2026-10-18-13-12.sql` taken before applying.
- Chat directory test (12/12 in `chat.service.spec.ts`); directory endpoint never returns emails/statuses (asserted).
- Full backend unit run after P3 changes: **178 tests / 21 files green**. `tsc --noEmit` clean (backend spec typing fixed: `auth.e2e-spec.ts` reset mocks restored to the shared mock object via mockResolvedValueOnce calls). Lint 0 errors.

### Mobile (code-complete, no device run)
- `lib/chat-api.ts` — chatApi (rooms/dm/directory/messages/send/markRead), mediaApi (presigned-upload flow for task photos: `POST /media/upload-url` scope:'task' → blob PUT → confirm; `GET /media/task/:id`), device push registration (`POST /devices` with Expo token, stored per-install device id in `token-store.ts`).
- `tabs/chat.tsx` — real `GET /chat/rooms` list with server unread_count badges; **sum of unread_count feeds the chat tab badge** (decision 9, via `TabBadgeContext.setBadge`); directory modal (`GET /chat/directory`, active-only, minimal fields) → `POST /chat/dm` → open detail.
- `pages/chat-detail.tsx` — real message load (`GET /chat/rooms/:id/messages`), send (`POST` with generated `clientMessageId`), read receipts (`POST .../read` up to max seq on focus); live updates via socket.io-client on namespace `/chat` with JWT handshake auth (`message:new`; connect_error tolerated, state falls back to focus-refresh). socket.io-client@^4.8.4 was added to mobile/package.json (the one planned new mobile dependency).
- `tabs/todo.tsx` — real ≤3 task-photo flow: count ready attachments via `GET /media/task/:id` first, image picker → presigned upload → confirm → refresh; `MEDIA_TASK_ATTACHMENT_LIMIT` surfaced as a localized alert; per-task thumbnail row.
- Push device registration wired fire-and-forget after successful phone login (`AuthContext.loginWithPhone` → `mediaApi.deviceSession()`).
- i18n en/de/zh: chat.newChat/empty/pickContact/close, todo.photoLimit.
- Verification: mobile `tsc --noEmit` **clean**; `npm run lint` **0 errors** (10 pre-existing-style warnings). No new secrets/logs; tokens used only in socket handshake auth like the axios client.

### Notes / constraints honored
- Media visibility rules strictly server-side: chat=member, task=assignee-or-manager, profile=any authenticated colleague (avatars only); never trusted from the client.
- Never weakened existing tests: legacy chat upload/confirm/visibility paths re-asserted in the rewritten `media.service.spec.ts`.

### Next
- Case closed by the P4 checkpoint below.

---

## P4 — Sync + offline queue + final audit

Status: BACKEND ✓ · MOBILE ✓ code-complete · LIVE-BATCH REPLAY NOT TESTED (no device)

### Backend — `material.log_create` handler (closed the pending slot)
- New `handlers/material.log_create.handler.ts`: validates `material_id` XOR `manual_name`, quantity ≥ 0.001, uuid shapes; delegates to `MaterialsService.consume` with `clientRequestId = op_id` (same idempotency rule as `leave.request_create`) so stock decrement / version bump / `MATERIAL_STOCK_CONFLICT` / `MATERIAL_ITEM_AMBIGUOUS` semantics are bit-for-bit shared with the API path (plan T5).
- Removed the `UnavailableModuleSyncHandler` slot for materials in `sync.module.ts`; all 7 documented op types now have live handlers. New op types must add either a handler or a documented slot (comment left in the module).
- `sync.module.spec.ts` updated: the material slot is now asserted live (`available: true` + handler surface) — a legitimate expectation change from "slot pending (PRD Q2)" to "owner exists", asserted, not silently weakened.
- Backend final state: unit **21 files / 182 tests green** (handlers 18 incl. new material handler block: payload validation, ambiguous/NaN/bad-uuid rejections, op_id idempotency pass-through, MATERIAL_STOCK_CONFLICT → permanent classification); e2e **14 files / 112 passed | 2 skipped (pre-existing skip)**; `tsc --noEmit` clean; build ✓; lint 0 errors (43 pre-existing warnings). `test/media.e2e-spec.ts` mocks updated for the new `{userId, role}` controller contract (same 403/404 coverage).

### Mobile — durable offline queue
- `lib/offline-queue.ts`: AsyncStorage-backed queue (`sync.queue.v2`), stable `op_id` UUIDs + per-device increasing `device_seq`, `client_ts` ISO stamps; flush via `POST /sync/batch` ({protocol_version: 1, device_id (persistent, token-store), batch_id, sent_at, operations ≤100}); result handling: applied → clear; duplicate+original_status applied → clear (replay-safe), duplicate+rejected → surfaced; rejected → surfaced + flagged; skipped_dependency/error → exponential backoff (5s→30s); connectivity failure → whole batch backoff. Listeners for pending/failed UI.
- Wired into the material tab (plan decision 11's primary offline op): network-error consumption falls back to the queue with `material.log_create` payload (`material_id` or `manual_name`+`unit`), banner "pending sync — automatic when online", flush on tab focus.
- Migration 004 live and verified earlier in this file; no further DB changes in P4.

### Final audit summary (per AGENT.md; screen-level device matrix NOT run — no emulator/device)
| Feature | Status |
|---|---|
| Phone E.164 dual-identifier login, status 403 codes | PASS (reg unit + e2e + live script) |
| Registration → verify → approval → login chain | PASS (reg spec 19; live 12/12; HTTP approve endpoint NOT exercised live) |
| Registration flag default off; prod SMS fail-safe 503, zero rows | PASS (reg specs) |
| Email login preserved | PASS (unit + e2e) |
| Time tracking (state, transitions, today total, travel) | PASS (existing suites + summary spec) — device matrix NOT RUN |
| Leave type filter, cursor regression | PASS (leave.typeFilter.spec) |
| Materials manual entry (no stock impact), catalog invariance | PASS (materials.manual.spec) |
| Task media ≤3 photos, scoped visibility, list endpoint | PASS (media.service.spec 17) |
| Chat directory (minimal PII, active-only) | PASS (chat.service.spec) |
| Chat messaging HTTP + socket (JWT handshake) | PASS (HTTP unit/e2e; socket e2e 5 tests) |
| Mobile screens wired (start/todo/material/vacation/sick/chat/profile) | code-complete; tsc + lint green; manual matrix NOT RUN |
| Unread badge aggregation (chat unread sum) | code-complete (verified by review; manual NOT RUN) |
| Push device registration | code-complete (Expo token → POST /devices; live round-trip NOT RUN) |
| Offline queue + batch sync | code-complete; **live replay ×5 NOT RUN** (needs device + backend) |
| Per-request status check in JwtStrategy (A2) | NOT IMPLEMENTED — open decision in plan §8 (recommended: yes w/ cache) |
| SMS provider (A1) | BLOCKED external decision; flag stays OFF in production |

### Commands actually run (final state)
- `backend`: `npm run test` → 182/182 green; `npm run test:e2e` → 112 passed | 2 skipped; `npm run lint` → 0 errors; `npx tsc --noEmit` → clean; `npm run build` → ✓; `node-pg-migrate up` → 004 applied + schema verified.
- `mobile`: `npx tsc --noEmit` → clean; `npm run lint` → 0 errors / 10 warnings; `npm install socket.io-client` added one dependency.

### Remaining gaps / risks
1. Manual device matrix never run (no emulator/device in this environment). Acceptance screen pass/fail is code+check level only.
2. Live `POST /sync/batch` replay ×5 idempotency and two-device chat not exercised (device-bound).
3. A1 (SMS provider) and A2 (per-request status check) remain open product decisions per plan §8.
4. Notifications unread badge (`notifications?unreadOnly=true`) exists server-side; mobile notifications badge surface not wired (chat badge is).
5. `PATCH /auth/me` with `phone: null` clears the phone; display-only flows rely on this — behavior added this session and covered by construction (SQL clear path), not by a dedicated new unit test.

### Next action for any resuming agent
- All four phases implemented and verified to the environment's limits. Remaining work is device-based verification and the A1/A2 decisions — see the gaps above.

---

---

## P5 — Avatars (upload + display), sick-days parity, materials catalog endpoints

Status: BACKEND DONE ✓ (unit 25 files / 193 tests green, build ✓) · ADMIN DONE ✓ (tsc clean, build ✓) · MOBILE DONE ✓ (tsc + lint green; device matrix pending)

### A — Profile picture upload + real avatars everywhere

**Backend — 2 bug fixes + exposure**
- `auth.service.getMe`: SELECT was missing `driver_license`/`avatar_media_id` (both always serialized null) — added, plus a `LEFT JOIN media_attachments` (scope='profile', status='ready') that returns `avatarUrl` (R2 public URL via `R2StorageService.getPublicUrl`, dual-cased `avatarUrl`/`avatar_url`).
- `auth.service.updateMe`: `avatarId: null` could never clear the avatar (SQL CASE kept the old value). Fixed with an explicit `$9` "field present" boolean flag; omitted field still keeps the current value.
- Avatar exposure (chat was deliberately name-only): member rows in `GET /chat/rooms`, room detail, group create, DM create/get, `addMember` (incl. socket broadcast payload), and `GET /chat/directory` now join `media_attachments` and return `avatar_id` + `avatar_url` (directory keeps its no-emails/no-statuses PII rule — avatar only). `ChatMemberRecord` gains `avatar_id`/`avatar_url`; `first_name/last_name/email` widened to nullable.
- Admin user endpoints (`admin.service` `userRow`/`listUsers`/`getUser`/`updateUser`) now return `avatarId` + `avatarUrl` (shared JOIN/mapper helper; updateUser re-reads inside the tx after update).
- Leave endpoints (`leave.service` `listRequests`/`getRequest`) join the requester avatar into `user.avatarUrl` so the admin Absences cards can show photos.
- `MediaModule` is now imported by `AuthModule`, `AdminModule`, and `LeaveModule` (R2StorageService injection); no cycles (media imports only DatabaseModule).
- New unit tests: directory avatarUrl mapping (chat.service.spec), updated constructor mocks (auth.registration/auth.password-reset/admin.service/leave specs get a `{ getPublicUrl }` mock).

**Mobile**
- `lib/avatar.ts`: `pickAvatarImage()` (expo-image-picker, square crop, quality 0.7; throws `{code:'PERMISSION_DENIED'|'CANCELED'}` for expected flows) + `isExpectedAvatarError`.
- `lib/chat-api.ts`: `mediaApi.uploadProfileAvatar()` — 'profile'-scope clone of the proven task-photo flow (presign → PUT → confirm).
- `lib/api.ts`: `MeResult` types `avatarId`/`avatarUrl`; `updateMe` accepts `avatarId: string | null`.
- `components/UserAvatar.tsx`: shared avatar (photo → fallback silhouette), optional-blackground/silhouette colors for dark/light surfaces.
- `tabs/profile.tsx`: dummy `thomas-avatar.jpg` replaced by the real `me.avatarUrl`; tap avatar → picker → upload → `PATCH /auth/me {avatarId}` → `refreshMe()`; camera badge overlay; long-press removes (`avatarId: null`); inline error line.
- `pages/profile-detail.tsx`: real photo, camera overlay in edit mode (tap = change, long-press = remove).
- `tabs/chat.tsx` + `pages/chat-detail.tsx` + directory modal: real member avatar (`avatar_url`) with silhouette fallback.
- i18n: `profile.changePhoto` / `profile.removePhoto` (en/de/zh); permission dialogs reuse existing `todo.permissionRequired` + `todo.cameraPermissionMessage`.

**Admin (display only, per decision)**
- `UserRow` gains `avatarUrl`; `ChatMember` gains `avatar_url`; `DirectoryUser` gains `avatarUrl`; leave `user` gains `avatarUrl`.
- Existing `Avatar` component (`src` prop already supported) now receives photo URLs at: EmployeesView cards, MessagesView room list/DM header/directory modal/members modal, AbsencesView cards, EmployeeTimesheetInspector header. Group chats keep initials.
- Note: `admin` node_modules was missing `socket.io-client` (declared in package.json) — `npm install` restored it; pre-existing tsc noise only.

### B — Sick days now behave like vacation (same UX; no balance — by design)

- `pages/sick-days.tsx` mirrors `pages/vacation.tsx`: **added the missing "+" button** in the header (before this, the add modal existed but nothing opened it), full/am/pm day-part selector, optional note field, and vacation-style status cards (colored pill + dot + ALWAYS-visible status label, day count).
- `leaveApi.create` sends `firstDayPart`/`lastDayPart` (backend already supported day parts for sick) + `reason`; list stays server-filtered `?type=sick`.
- Deliberately kept: no balance header (sick never touches `leave_balances`), past dates allowed (sick backdating guard relaxed server-side up to 30 days).
- i18n: new `sickDays.{fullDay,morning,afternoon,reason,unitDay,unitDays,status.*}` keys (en/de/zh).
- Backend: no changes required — sick flows through the same approve/reject pipeline as vacation.

### C — Materials: admin catalog management now actually exists

**Finding (matches the earlier diagnosis)**: admin `MaterialsView` called write routes that did not exist (all 404), `?archived=true` was ignored, and mobile "my materials" hit a wrong route → always empty. Mobile→backend consumption itself was working end-to-end (stock decrement, idempotency, offline queue).

**Backend — new routes (owner/manager, JWT + RolesGuard, audit-logged):**
- `POST /materials` — create with opening stock (CreateMaterialDto).
- `PATCH /materials/:id` — partial edit, `version` required → 409 `VERSION_CONFLICT` on stale writes (UpdateMaterialDto).
- `POST /materials/:id/stock-adjustments` — restock/count-correction delta; client-side negative clamp → 409 `MATERIAL_STOCK_NEGATIVE` (StockAdjustmentDto).
- `DELETE /materials/:id` — archive (soft delete); `POST /materials/:id/restore`.
- `GET /materials?archived=true` — archived list (DTO + service where-clause flip; default remains active-only).
- 23505 on sku → 409 `MATERIAL_SKU_IN_USE` (mapSkuConflict helper). New unit spec `materials.catalog.spec.ts` (8 tests: role check, create+audit, SKU conflict map, version conflict without write, restock + negative rejection, archive/restore, 404s).

**Mobile:**
- `domain-api.myConsumptions`: `GET /material-logs` → **`GET /materials/consumption`** (correct server route; the `.catch(() => [])` no longer hides a 404) — the "my materials" history now populates.
- Consumption modal gains a **task picker** (`GET /tasks/mine`): catalog consumption now sends `taskId` (backend returns 422 `MATERIAL_CONTEXT_REQUIRED` without it, so the picker is required + inline hint for catalog entries; optional for manual entries).
- Offline queue payloads now carry `task_id` for catalog ops (snake_case, matches `material.log_create` sync handler contract).
- i18n: `material.{selectTask,taskRequiredHint,noTasks}` (en/de/zh).

### Commands actually run
- `backend`: `npx tsc --noEmit` clean; `npm test` → **25 files / 193 tests green**; `npm run build` ✓; lint 0 errors (pre-existing warnings only). `npm run test:e2e` NOT run this session (backend/.env.test with TEST_DATABASE_URL not present in this checkout).
- `admin`: `tsc --noEmit` clean after installing the missing declared dep; `npm run build` ✓.
- `mobile`: `npx tsc --noEmit` clean; `npm run lint` → 0 errors (pre-existing warnings).

### Gaps / follow-ups
1. Manual device matrix again NOT run (picker + upload + avatar render flows verified at code/type level only).
2. Avatar URLs depend on `R2_PUBLIC_URL`/`R2_PUBLIC_DEV_URL` (public bucket domain). Fallback URL (`https://{bucket}.r2.cloudflarestorage.com/{key}`) is NOT actually public when no public base is configured — ship the public base or switch avatars to signed GETs.
3. Media/profile scope has no per-scope size/type cap beyond the global media rules (25 MB, allowed image types); consider width/height/bytes guard for avatars later.
4. Materials `MATERIAL_CONTEXT_REQUIRED` geometry: manual entries don't need attribution (unchanged plan decision 4).
5. No fresh e2e (TEST_DATABASE_URL missing); server-side integration for the new materials routes is covered by unit tests + exact-route parity with the admin actions.
6. Sick approvals still required (user chose "same UX" — not auto-approved).
