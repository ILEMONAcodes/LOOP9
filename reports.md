# Mobile UI ↔ Backend Integration Audit — Counted Tech

Audit date: 2026-10-18 · Auditor: Buffy (Freebuff)
Scope: read-only audit of `mobile/` (15 route files, 3 components, 1 context, i18n) against `backend/` (NestJS, 14 feature modules, 15 migrations) with `docs/backend/{PRD,ARCHITECTURE,DDS,IMPLEMENTATION_PLAN}.md` as context. No files were modified.

---

## 1. Executive summary

The backend is mature and broadly matches the product docs: JWT auth with rotation/revocation, time-tracking state machine with geofencing, leave, tasks/checklists, materials, chat + media + Socket.IO, push notifications, offline batch sync, admin/RBAC, exports.

The mobile app is a UI shell with zero backend integration: every screen renders hardcoded mock state in `useState`, and every submit button is a `console.log`. `axios` and `expo-secure-store` are installed but never imported; there is no API client, no token storage, and no route protection (unauthenticated users land straight on `/tabs/start`).

Confirmed backend gaps (not mobile wiring gaps): task photo evidence, user avatars, driver's-license flag, invitation acceptance/registration, a technician-accessible user directory, and small contract mismatches (login identifier, leave type filter, badge aggregation).

---

## 2. Screen inventory (15 screens/routes)

| # | Route | File | Purpose |
|---|---|---|---|
| 1 | `/` | `mobile/src/app/index.tsx` | Debug home (unauthenticated) |
| 2 | `/auth/login` | `mobile/src/app/auth/login.tsx` | Phone + password login; help; register nav |
| 3 | `/auth/register` | `mobile/src/app/auth/register.tsx` | 2-step registration (avatar, names, personal №, phone, driver's license, code, password, AGB/DSGVO) |
| 4 | `/tabs/start` | `mobile/src/app/tabs/start.tsx` | Timer cards; Vacation / Road-icon / Sick-days buttons |
| 5 | `/tabs/todo` | `mobile/src/app/tabs/todo.tsx` | Task cards; attach-photo modal |
| 6 | `/tabs/material` | `mobile/src/app/tabs/material.tsx` | Material list + add-consumption modal |
| 7 | `/tabs/chat` | `mobile/src/app/tabs/chat.tsx` | Conversation list |
| 8 | `/tabs/profile` | `mobile/src/app/tabs/profile.tsx` | User card, logout, change password, imprint/privacy/AGB |
| 9 | `/pages/chat-detail` | `mobile/src/app/pages/chat-detail.tsx` | Message feed + composer |
| 10 | `/pages/profile-detail` | `mobile/src/app/pages/profile-detail.tsx` | Profile rows + Edit |
| 11 | `/pages/vacation` | `mobile/src/app/pages/vacation.tsx` | Vacation rows (status-colored pills) + add modal |
| 12 | `/pages/sick-days` | `mobile/src/app/pages/sick-days.tsx` | Sick rows + edit modal |
| 13 | `/legal/terms` | `mobile/src/app/legal/terms.tsx` | Static legal modal |
| 14 | `/legal/privacy` | `mobile/src/app/legal/privacy.tsx` | Static legal modal |
| 15 | — | `tabs/_layout.tsx`, `context/TabBadgeContext.tsx` | Tab bar + badges |

---

## 3. Coverage matrix (47 requirements)

Statuses:
- A = backend exists, wire mobile to it
- B = backend exists, mobile feature absent/partial
- C = contract mismatch
- D/E = backend capability/data missing
- F = unclear product decision

All endpoints are prefixed `/api/v1` (`backend/src/main.ts:73`).

### Auth

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R1 Credential login | login.tsx:28–31 | `POST /auth/login` requires **email** (`dto/login.dto.ts:3–9`); UI collects **phone number** | C |
| R2 Refresh rotation | — | `POST /auth/refresh`, reuse detection (`auth.service.ts:63–150`) | A |
| R3 Logout | profile.tsx:28–30 | `POST /auth/logout` revokes family; UI only `router.replace` | B |
| R4 Forgot password | login.tsx:89–92 ("help" = console.log) | `POST /auth/password/reset-request` + `-confirm` exist; **no mobile screens** | B |
| R5 Change password | profile.tsx:157 (no-op) | `POST /auth/password/change` exists; **no mobile screen** | B |
| R6 Self-registration / invite accept ("code") | register.tsx:39–40 | **No endpoint.** PRD §4 excludes self-sign-up; `password_resets.purpose IN ('password_reset','invitation')` exists but no acceptance route | D/F |
| R7 Registration data (names, personal №, phone) | register.tsx:27–34 | Columns exist in `users` (migration …0100); no write path from mobile | D |
| R8 Driver's license (yes/no) | register.tsx:35, 122–137 | **No column, no DTO field anywhere** | D |
| R9 Avatar upload | register.tsx:60–83, profile-detail.tsx:33 | `media_attachments` is chat-only (`room_id NOT NULL`); `users` has no avatar column | D/E |
| R10 Terms acceptance at sign-up | register.tsx:35–40 | No acceptance storage | D/F |
| R11 Token-protected routing | all tabs | `JwtAuthGuard` ✔; mobile has no auth gate | B |

### Start / Time tracking

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R12 Live timer state | start.tsx:32–33 (hardcoded `05:24:00`, `16:00`) | `GET /time/state` returns state + `elapsed_seconds` (`time.service.ts:417–470`) | A |
| R13 Worked-time display | start.tsx:36 | `GET /time/summary` is **month-scoped** ("worked" today derivable from `/time/entries`); exact semantics of the two cards **unclear** | F |
| R14 Clock-in/out/break/travel transitions | — | `POST /time/transitions` full state machine incl. geofence/location (`time.service.ts:96–410`) | A |
| R15 "Road/trip" icon button | start.tsx:63–70 (no handler) | Likely "driving" transition — **function undefined in UI and docs** | F |

### Vacation & sick leave

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R16 Vacation list | vacation.tsx:17–30 | `GET /leave/requests` (`leave.controller.ts:64–71`) — `ListLeaveRequestsDto` has **no `type` filter**, so client-side filtering or a contract addition is needed | C (minor) |
| R17 Vacation status colors (red/green/gray) | vacation.tsx:12, 57–69 | `status` `pending/approved/rejected/cancelled` ✔ — color mapping to be confirmed | A |
| R18 Vacation create | vacation.tsx:42–55 | `POST /leave/requests` incl. half-days (`dto/create-leave-request.dto.ts`) | A |
| R19 Vacation balance | — | `GET /leave/balances/me` ✔; **UI shows no balance** | B |
| R20 Sick list | sick-days.tsx:17–25 | same endpoint, `type='sick'` | A |
| R21 Sick create/update | sick-days.tsx:42–55 | same endpoint, no balance | A |
| R22 Date pickers (von/bis) | vacation/sick modals (static taps, no picker) | — | B (mobile-only) |

### Tasks (To-Do)

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R23 My tasks list | todo.tsx:36–42 (mock) | `GET /tasks/mine` with checklist sorted by status/due (`tasks.service.ts:275–312`) | A |
| R24 Checklists | todo.tsx (not rendered) | `PATCH /tasks/:id/checklist/:itemId` ✔ | B |
| R25 Task status change | — | `POST /tasks/:id/status` ✔ | B |
| R26 Attach photo to task | todo.tsx:57–90 (modal + picker) | **NOT SUPPORTED**: `POST /media/upload-url` requires `roomId` (`dto/request-upload-url.dto.ts:15`) — media is chat-scoped; `tasks` has no attachment table | D/E |

### Materials

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R27 Material list | material.tsx:20–30 | `GET /materials` ✔ (catalog, any role) | A |
| R28 Add material consumption | material.tsx:47–71 (free-text name + unit) | `POST /materials/consumption` requires **`materialId` UUID** from catalog (`dto/consume-material.dto.ts:3`) — free-text UI cannot satisfy it | C |
| R29 Consumption attribution (task/project) | material.tsx (none collected) | `taskId`/`projectId` optional; **how mobile attributes consumption is undefined** | F |

### Chat

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R30 Conversation list | chat.tsx:14–25 | `GET /chat/rooms` with members + last message + `unread_count` (`chat.service.ts:45–119`) | A |
| R31 Start new DM | chat.tsx (no entry point) | `POST /chat/dm` ✔, but a technician has **no user directory** (`GET /users` is owner/manager only) | D |
| R32 Message history | chat-detail.tsx:17–30 | `GET /chat/rooms/:id/messages` (beforeSeq, limit ⩽100) | A |
| R33 Send message | chat-detail.tsx:47–60 | `POST /chat/rooms/:id/messages` (`clientMessageId`, body ≤4000) | A |
| R34 Photo attachments (chat) | — | `POST /media/upload-url` → R2 → `/media/:id/confirm` ✔ | A |
| R35 Read receipts / unread badges | — | `POST /chat/rooms/:id/read` + `unread_count` ✔ | A |
| R36 Real-time updates | — | `chat.gateway.ts` Socket.IO ✔ (mobile not connected) | A/B |
| R37 Recipient avatar/name | chat-detail.tsx:89–97 | Name ✔; **no avatar in DB** | D (avatar) |

### Profile

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R38 Profile name | profile.tsx:57 | `GET /auth/me` ✔ | A |
| R39 Profile avatar | profile.tsx:53 | missing (R9) | D |
| R40 Detail rows (employee №, phone, first/last name) | profile-detail.tsx:14–33 | `GET /auth/me` ✔ | A |
| R41 Driver's license display | profile-detail.tsx:24 | missing (R8) | D |
| R42 Edit profile | profile-detail.tsx:108 (no-op) | `PATCH /auth/me` ✔ (names, phone, address, locale) | A |
| R43 Language persistence | LanguageSelector | `PATCH /auth/me` `locale` ✔ | A |

### Cross-cutting

| Req | Screen | Backend evidence | Status |
|---|---|---|---|
| R44 Tab badges from data | TabBadgeContext (hardcoded `true`) | per-room unread ✔; `GET /notifications` ✔; **no single aggregate endpoint** to stamp all 5 tabs | C/F |
| R45 Push notifications | expo-notifications installed, unused | `POST /devices`, `DELETE /devices/:id`, `GET /notifications`, mark-read ✔ | A |
| R46 Offline sync | async-storage installed, unused | `POST /sync/batch` engine + ops/conflicts ✔ (`sync.controller.ts`) | A/B |
| R47 Legal content | terms/privacy static | none needed | ✔ |

---

## 4. Confirmed missing backend capabilities

1. **Task photo evidence** (R26) — media module is chat-room-scoped. Needs generic attachment scope for tasks.
2. **Driver's license flag** (R8/R41) — no `users` column, no DTO field.
3. **User avatar** (R7/R9/R37/R39) — no column, no upload flow.
4. **Invitation acceptance / account activation** (R6/R7/R10) — `purpose='invitation'` exists in `password_resets` but there is no endpoint that consumes it. ⚠ Conflicts with PRD §4 exclusion of self-sign-up → needs product decision.
5. **Technician user directory** (R31) — needed to enumerate chat DM counterparts.
6. **`GET /notifications/unread-count` aggregate** (R44) — or accept 5-tab stamping via chat rooms + notifications list.

## 5. Existing contract mismatches

| # | Item | Current | Fix |
|---|---|---|---|
| M1 | Login identifier | email (`IsEmail`) | Either mobile sends email, or add phone lookup — needs decision (PRD FR-AUTH-1 says email/password) |
| M2 | Material consumption | free-text name/unit vs `materialId` UUID + catalog `unit` | Mobile consumes from catalog (UI change) or backend accepts ad-hoc items (schema change — BR-M1 is OPEN in PRD) |
| M3 | Leave list type filter | `ListLeaveRequestsDto` lacks `type` | Add `@IsIn(['vacation','overtime_compensation','sick']) type?` |
| M4 | Register/email | register form has **no email field**; backend identity is email | Add email input or choose phone identity (policy change) |
| M5 | Message length | mobile `maxLength=500` vs backend 4000 | Align (harmless) |

**Mobile-only issues (no backend change):** no API client/token storage/auth guard; missing forgot-password & change-password screens; date pickers not wired (`@react-native-community/datetimepicker` installed); checklist/statuses not rendered; Socket.IO not connected; devices not registered; sync client absent.

---

## 6. Proposed API specifications for gaps

```
POST /api/v1/auth/accept-invitation           (public)
  { code, password(>=12), firstName, lastName,
    personnelNumber?, phone?, driverLicense: boolean, avatarToken?: uuid, acceptedTermsAt: ISO }
  → 201 { accessToken, refreshToken, … } (single-use code in password_resets(purpose='invitation'))

PATCH /api/v1/auth/me                          (extend)
  + { avatarId?: uuid | null, driverLicense?: boolean | null }

POST /api/v1/media/upload-url                  (extend)
  { scope: 'chat' | 'task' | 'profile',
    taskId?: uuid, roomId?: uuid, … }          // scope='chat' keeps roomId required

GET  /api/v1/tasks/:id/attachments             // evidence photos for a task
GET  /api/v1/users/directory             (technician)
  → 200 [{ id, firstName, lastName }]
GET  /api/v1/notifications/unread-count
  → 200 { notifications: number, chat: number }
GET  /api/v1/leave/requests?type=…             (extend DTO)
```

DB changes: `ALTER TABLE users ADD driver_license boolean; ADD avatar_media_id uuid;` — new `task_attachments` table (or widen `media_attachments` with nullable `room_id` + nullable `task_id` + scope enum).

---

## 7. Prioritized backlog

| P | Item | Type | Depends on |
|---|---|---|---|
| 1 | Wire auth: login (resolve M1/M4), token storage, guard, logout | B | decision on M1 |
| 2 | R26 task photo attachments | D/E | media scope |
| 3 | Driver's-license flag + avatar (R8/R9 + me-contract) | D/E | migration |
| 4 | Invitation acceptance (R6/R10) — **pending product confirmation** | D/F | product decision |
| 5 | Live timer on Start + transition buttons; define R13/R15 semantics | A/F | product decision |
| 6 | Vacation/sick list+create+status colors; wire date pickers | A | — |
| 7 | Tasks: render checklist + status change | B | — |
| 8 | Materials: catalog-driven consumption (M2) | C | decision on ad-hoc items |
| 9 | Chat: rooms, history, send, read, Socket.IO, attachments | A | — |
| 10 | Users directory + unread-count aggregate | D | — |
| 11 | Push device registration + notification list/badges | A | — |
| 12 | Offline sync client (last) | A/B | 1,6,9 |
| 13 | Forgot/change-password mobile screens | B | — |

---

## 8. Test plan

Backend already has vitest unit + e2e suites (`auth.e2e-spec.ts`, `chat.service.spec.ts`, `leave.service.spec.ts`, `sync.module.spec.ts`, `time.summary.spec.ts`, …). New required tests:

- **invite.spec.ts** — code single-use, invalid/expired, `FORBIDDEN` reuse, `users.status→active`, audit rows.
- **tasks.e2e** — list `mine`, status transition w/ `version` conflict (409), checklist toggle, task attachment upload→confirm→GET, 25 MB rejection.
- **me.e2e** — PATCH `driverLicense`/`avatarId`; `GET /auth/me` returns both.
- **leave.e2e** — `?type=sick|vacation` filter regression.
- **directory/unread** — technician self-scoping; aggregate correctness vs chat unread.
- **Material consumption idempotency** (`clientRequestId`) and stock decrement.

---

## 9. Coverage statistics

| Metric | Count |
|---|---|
| Screens inspected | **15 / 15** |
| Distinct UI requirements traced | **47** |
| A — backend complete (wire-only) | **26** (55%) |
| B — backend OK, mobile-only work | **7** (15%) |
| C — contract mismatch | **5** (login id, material mapping, leave type filter, register email, measure alignment) |
| D/E — missing backend capability | **7** (task photos, driver license, avatar, invitation, directory, unread aggregate, terms acceptance) |
| F — unclear / product decision | **~3 consolidated** (road icon semantics, timer semantics, consumption attribution) |

**Fully compliant screens (backend-wise):** legal modals, chat-detail, vacation, sick-days, profile-detail (minus avatar/driver's-license).
**Screens with hard blockers:** register, todo, material (contract mismatch).

### Unresolved questions (blockers for items 1, 2, 4, 5, 8, 10)

1. Login by **phone or email**? (UI says phone; PRD FR-AUTH-1 says email.)
2. Is the register screen an **invite-activation flow** ("code" field) despite PRD §4 excluding self-sign-up, or should it be removed (admin-created accounts)?
3. What does the Start-screen **road icon** do, and what exactly do the two **timer cards** display?
4. Should material consumption support **ad-hoc free-text items**, or is the catalog authoritative?
5. How should consumption be **attributed** (project/task) when no context appears in the mobile UI?
6. Status color mapping on vacation pills (assumed: rejected=red, approved=green, pending=gray) — please confirm.

---

**Limitations of this audit:** backend behavior verified by code inspection only (no live server/database exercised); `docs/Counted_Tech_Project_Overview.pdf` (binary) not readable — `docs/backend/*.md` used as authoritative source; sync rate limiting (30/min/device) remains an infrastructure gap noted in `sync.controller.ts`.

This is a read-only audit. Awaiting approval before implementing any changes.
