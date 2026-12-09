# Revised Implementation Plan (Safety-Reviewed) — Counted Tech mobile ↔ backend

Date: 2026-10-18 · Status: awaiting final approvals (§8) · Planning only — no code, migrations, endpoints, commits, or pushes made in this run.

Revised from the accepted-in-principle plan after incorporating the seven implementation safeguards. Supersedes previous content of this file; `reports.md` remains the original audit.

---

## 0. Grounding facts (verified this run)

1. **Chat gateway:** namespace `/chat`; auth via `socket.handshake.auth.token` (JWT, HS256) at `chat.gateway.ts:39–48`; auto-joins room/user channels. Mobile lacks `socket.io-client` (one new mobile dependency).
2. **Media visibility:** `getMedia` is chat-member-only (`media.service.ts:95–123`); task/profile scopes need new visibility rules.
3. **Registration/SMS infrastructure:** none exists; `password_resets.purpose='invitation'` is dead schema; the only outbound channel is Expo push. SMS delivery is an open decision (§8, A1). Existing precedent: `requestPasswordReset` exposes a token only when `NODE_ENV !== 'production'` (`auth.service.ts`) — this run tightens that pattern.
4. **Account-status enforcement today:** login blocks non-`active` users and refresh re-checks status (`auth.service.ts:59`, `:113`), but `jwt.strategy.ts` validates claims only — a status change can leave a valid access token for up to 15 min. See §3-T7 and §8, A2.
5. **Time machine:** travel already validated (`working→driving` requires a project — `TIME_PROJECT_REQUIRED`, `time.service.ts:171–186`).

---

## 1. Decision mapping (11 approved decisions → UI / backend / database / tests)

| # | Decision | Mobile UI | Backend | Database / migration | Tests |
|---|---|---|---|---|---|
| 1 | Phone + password login | login sends phone (E.164 via country selector); error codes mapped | `LoginDto { phone? \| email? }` (xor); reject inputs without `+` — **no default country**; pending-status 403 codes | `users.email` nullable; partial UNIQUE index on `phone` after data-prep dedup (§5) | login e2e: phone ok; unverified/unapproved/deactivated → 403 codes; non-E.164 input → 422 |
| 2 | Self-registration + verification + approval | 3-step flow; explicit country-code selector (no preselected default) | `POST /auth/register`, `/auth/verify-phone`, `POST /admin/users/:id/approve`; hashed 6-digit code, 10 min TTL, 3 attempts, single-use | `users.status` CHECK + `pending_verification`,`pending_approval`; new `phone_verifications` | full activation chain e2e; expiry/replay/attempt-limit; production without SMS → 503, no rows written (S3) |
| 3 | Session + today worked time, clock controls | Start: elapsed card, today total (client-computed), 4 transition buttons, travel with project picker | none new | none | existing state-machine suites stay green; offline path via sync |
| 4 | Catalog + manual materials, attribution optional | catalog dropdown **+ manual entry**; attribution optional | `ConsumeMaterialDto`: `materialId` XOR `manualName`; drop hard `MATERIAL_CONTEXT_REQUIRED`; keep `PROJECT_NOT_ASSIGNED` when project given | `material_consumptions.material_id` nullable + `manual_name` + CHECK | **S5**: manual rows never touch `materials` stock; catalog path stock/idempotency unchanged |
| 5 | Chat discovery + messaging | directory modal → `POST /chat/dm` | `GET /chat/directory` → `{id, firstName, lastName, role}`, active-only | none | tech allowed; no emails/statuses; deactivated excluded |
| 6 | Status colors + labels | approved=green, pending=amber, rejected=red, cancelled=grey **+ text label always** | none | none | mapping unit test |
| 7 | ≤3 task photos | todo modal limited to 3 | `scope:'task'` + count enforcement in `confirmUpload`; type/size validation exists | widen `media_attachments` (room nullable, task nullable, scope enum, scoped CHECKs) | 4th photo → 422; non-assignee → 403; list endpoint |
| 8 | Restricted directory | as #5 | as #5 | none | as #5 |
| 9 | Mobile badge aggregation | chat `unread_count` sums + `notifications?unreadOnly` | **none** | none | existing suites |
| 10 | Leave `type` filter | server-side filtering | DTO + service `?type=` | none | regression incl. cursor |
| 11 | Offline queue/sync | durable queue, idempotency keys, backoff, pending/synced/failed UI | reuse `POST /sync/batch` (7 op types) | none | replay ×5 ⇒ `applied` once then `duplicate`; conflicts surfaced |

---

## 2. Corrected findings

- **Backend gaps:** task photos (Δchat-scoped media + visibility), driver's-license/avatar columns, leave `type` filter, chat directory, registration/verification/approval (new).
- **Dropped:** unread-count aggregate endpoint (decision 9 — existing APIs suffice).
- **Corrected:** material context was `MATERIAL_CONTEXT_REQUIRED` → relaxed per decision 4 without weakening stock/idempotency rules (§3-T5).
- **Mobile-only:** API client/secure token store, guard, all screen wiring, country selector, pickers, socket client, badge aggregation, offline queue.
- **Removed per safeguard 2:** the `+49` default assumption. E.164 normalization with an explicit in-app country selector; backend rejects numbers without `+`.

---

## 3. Agreed auth contract (single source for backend + mobile — safeguard 6)

Mobile implements **phone-only auth from day one**; no temporary email-only flow is built.

```
Normalization (shared, exercised in both app + backend unit tests):
  E.164 = '+' + 8..15 digits; strip spaces/dashes/parentheses; reject otherwise (422 VALIDATION).
  No default country: the mobile country selector supplies '+<cc>'. Backend never infers.

POST /api/v1/auth/register      (public; gated by env flag AUTH_REGISTRATION_ENABLED, default off → 404)
  body { phone: E.164, password ≥12, firstName, lastName, personnelNumber?, acceptedTerms: true }
  → 201 { phoneMasked, message } ; user status = 'pending_verification' (NO tokens issued)
  → 409 AUTH_PHONE_IN_USE | 422 VALIDATION
  SMS-code path: hashed 6-digit code (sha256, peppered), expires 10 min, max 3 attempts, single-use.
    • dev/test only (NODE_ENV ∈ {development,test}) AND fallback enabled:
      response adds { devCode } — NEVER in production responses or logs.
    • production without configured provider → 503 { code: 'AUTH_SMS_UNAVAILABLE' };
      transaction rolls back — no user row, no code row (safeguard 1: fail safely).

POST /api/v1/auth/verify-phone  (public)
  { phone, code } → 200 { message, status: 'pending_approval' } (still NO tokens)
  fail: 400 AUTH_CODE_INVALID (attempts counted) / code expired → 400 AUTH_CODE_EXPIRED / attempts exhausted → 429 AUTH_CODE_ATTEMPTS_EXCEEDED

POST /api/v1/auth/login
  { phone } or { email } (xor) + password
  → 200 { accessToken, refreshToken, tokenType, expiresIn } ONLY when status='active'
  → 403 { code } AUTH_PENDING_VERIFICATION | AUTH_PENDING_APPROVAL | AUTH_ACCOUNT_DEACTIVATED (each audit-logged)

POST /api/v1/auth/refresh → rotation as today; status re-checked; non-active → 401/403 AUTH_ACCOUNT_STATUS.

POST /api/v1/admin/users/:id/approve (owner, manager) — 'pending_approval' → 'active'; audited; idempotent.
```

**Error-code list (shared):** `AUTH_PHONE_IN_USE, AUTH_PENDING_VERIFICATION, AUTH_PENDING_APPROVAL, AUTH_ACCOUNT_DEACTIVATED, AUTH_CODE_INVALID, AUTH_CODE_EXPIRED, AUTH_CODE_ATTEMPTS_EXCEEDED, AUTH_SMS_UNAVAILABLE, VALIDATION`.

### T-item summaries (acceptance criteria + tests)

- **T1 Phone login/normalization** — dual-identifier login (`phone` xor `email`), E.164 validation, normalized-at-write, partial-unique index. Tests: phone login e2e, 422 non-E.164, 409 duplicate write (both registration and `PATCH /auth/me` phone update).
- **T2 Registration chain** — register → verify → *await admin approval* → login fails with `AUTH_PENDING_APPROVAL` → approve → login succeeds (tower test). Tests: `auth.registration.e2e` incl. 503-safe production fail (env-matrix test), code replay/expiry/attempt limits, `verify` never issues tokens (assert response shape).
- **T3 Status gating (safeguard 3)** — issuance-time enforcement + refresh re-check are **explicitly tested**: (a) `pending_verification` and `pending_approval` accounts receive no token from any auth endpoint; (b) a token minted for an `active` user whose status later flips to `pending_approval` is rejected at next refresh; (c) protected resources require a token that only these paths issue. Optional per-request status check (closes the ≤15-min window) = §8, A2.
- **T4 Leave `type` filter** — DTO + service regression incl. cursor.
- **T5 Material inventory safeguard (safeguard 5)** — manual entries: insert consumption row only; **no `UPDATE materials` statement executes** (test asserts stock + `version` unchanged); catalog entries: stock decrement, `version+1`, `MATERIAL_STOCK_CONFLICT`, and `clientRequestId` idempotency all unchanged (existing suite stays green; new branch tests added).
- **T6 Task photos / directory / me-fields** — as backlog B1/B2/B4; visibility rules per scope; ≤3 enforced in `confirmUpload` (counts `pending`+`ready`); non-assignee technician → 403.
- **T7 Badge aggregation** — mobile-only; chat unread sums + notifications `unreadOnly` flag.

---

## 4. Implementation phases + first-milestone steps (safeguard 7)

Phases (parallel-safe, unchanged in shape):
- **P1:** backend auth chain ∥ mobile M1–M5 (both against §3 contract; mobile is phone-only).
- **P2:** B1/B2/B3/B4 ∥ material/todo/leave/profile wire-ups.
- **P3:** chat (needs directory), photos (needs B1), badges, device registration.
- **P4:** offline sync; final coverage audit.

**First milestone "phone-first auth end-to-end" — small independently testable steps with rollback notes:**

| Step | Deliverable | Test gate | Rollback / safety |
|---|---|---|---|
| S1 | `phone_data_prep` migration: normalize existing `users.phone`, NULL out invalid/ambiguous values, dedupe conflicts keeping earliest account, write `phone_migration_report` (pure measurement first). **Never silently drops uniqueness violations.** | `node-pg-migrate` + report contents reviewed | Additive only; no behavior change; safe to re-run (idempotent) |
| S2 | Schema migration: `email` nullable, status CHECK recreate, partial unique index on `phone`, `phone_verifications` table | migration up + existing suites green | **Pre-step: `pg_dump` snapshot**; `down()` provided but documented dev-only per DDS forward-only policy; production rollback = restore snapshot |
| S3 | Auth endpoints (register/verify/login/refresh/approve) behind `AUTH_REGISTRATION_ENABLED` flag (default off → feature inert until enabled) | new `auth.registration.e2e` green; prod-fail-safe test (no provider + production ⇒ 503, zero rows) | Flag off ⇒ previous behavior; no schema revert needed |
| S4 | Mobile M1 API client + SecureStore + refresh queue | `tsc --noEmit`, unit tests for 401-retry queue | No release coupling; ships behind current UI |
| S5 | Mobile M2 guard + M3 phone login | manual matrix + typecheck | Old login UI remains in git history; rel ship |
| S6 | Mobile M4 register flow + M5 logout | full tower: register → verify (dev code) → approve → login | Registration endpoint remains flag-gated until A1 approved |

Deploy ordering: S1 → S2 → S3 → flip flag after A1 (SMS) is resolved.

---

## 5. Migration & compatibility risks (updated for safeguards)

- **Duplicate/invalid phone handling (safeguard 4):** S1 repairs data via normalization rules (E.164-able → normalized; ambiguous/local/invalid → NULLed with audit note; duplicates → earliest account keeps phone, others NULLed); the product never live-locks a user because legacy accounts retain email login. Index creation happens only after S1 reports zero unhandled conflicts.
- **`users.email` NOT NULL removal:** NULL-safe email lookups everywhere; admin-created accounts are unaffected; unique email index tolerates multiple NULLs (Postgres).
- **Status CHECK recreation:** verified against existing `invited/active/deactivated` rows; login returns explicit codes, never generic 401, for pending states.
- **SMS safety (safeguard 1):** code hashing, TTL, attempts, single-use; zero code leakage in production responses/logs (logger redaction test); production fail-safe = 503 + rollback of the registration transaction.
- **Inventory (safeguard 5):** T5 test matrix; no schema change to `materials`; only `material_consumptions` widens.
- **Task photos:** scoped CHECKs prevent chat/task/profile cross-wiring; `getMedia` visibility rules per scope; ≤3 count inside `confirmUpload` transaction.
- **Offline sync:** server-authoritative timestamps, `device_seq` ordering, conflicts surfaced; queue durable across app kills.

---

## 6. Verification plan

Backend: new suites (`auth.registration.e2e`, `phone.data_prep.spec`, `media.scope.spec`, `tasks.attachments.e2e`, `leave.typeFilter.spec`, `chat.directory.spec`, `materials.manual.spec`) while **every existing suite remains green** (no weakening of assertions). Mobile: `tsc --noEmit` + manual matrix per screen; two-device chat; sync replay ×5 idempotency; badge math vs chat unread; push round-trip via `test:websocket`. Final: re-run coverage audit with per-screen pass/fail.

---

## 7. First-milestone acceptance criteria (updated per safeguards)

1. Phone-only registration → verification (dev fallback) → admin approval → phone login; no tokens until `active`.
2. Existing email accounts log in unchanged throughout migration (S1–S3).
3. Duplicate or invalid legacy phone values are reported and safely neutralized before the unique index is created (S1 report reviewed).
4. No production path can expose a verification code in a response or log; production registration without a configured provider fails cleanly (503; no rows).
5. E.164 normalization has **no default country**; absent `+` is rejected server- and client-side.
6. Catalog material stock/idempotency behavior is bit-for-bit unchanged; manual entries never affect stock.
7. Mobile auth is phone-only from the first merge (no temporary email UI).
8. All existing backend test suites remain green between every step; mobile typecheck/lint clean.

---

## 8. Remaining decisions requiring approval

- **A1 — SMS provider for production:** vendor choice, credentials, per-SMS cost sign-off (~$0.05–0.10 EU SMS). Milestone 1 uses the dev/test fallback; the flag stays off in production until this is configured. *(blocks production rollout only)*
- **A2 — Per-request account-status enforcement:** add a status check inside `JwtStrategy`/guard (closes the ≤15-min revocation window; costs one DB lookup per request, cacheable). Recommended: yes, with short-TTL caching. *(security trade-off)*
- **A3 — Country selector list:** full EU/DACH-first list with search, no preselected default (safeguard 2). Confirm the initial country list scope.
- **A4 — Terms acceptance persistence:** store `accepted_terms_at` on `users` at registration (recommended) vs audit-log only.
- **A5 — Admin approval surface:** backend endpoint only in milestone 1, or also add an Approve action to the existing admin dashboard (`admin/` app) now.

---

## 9. What has not happened (by instruction)

No code written, no migrations created, no endpoints added, no commits, no pushes. Implementation begins with S1 after approvals; A1/A2/A3/A4/A5 can be answered in parallel with S1/S2 (non-blocking for the data-prep + schema steps).
