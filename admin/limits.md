# Limits, removed features and flow breaking points

Scope: the admin dashboard (`admin/`) wired to the NestJS backend (`backend/`) and how it lines up with the mobile app (`mobile/`). Items marked **Resolved** were fixed in code (backend, admin and/or mobile) and covered by unit tests or type checks; nothing here has been tested end to end against a running backend and a phone yet.

## 1. Breaking points in the admin ↔ mobile flow

Ordered by how likely they are to block a real user. "Fix" says where the change belongs.

### Blocking

| # | Where it breaks | What happens | Fix |
|---|---|---|---|
| 1 | ~~(Resolved) Employees added in the admin cannot sign in on mobile.~~ | Mobile login is phone-only (E.164). Resolved: Backend accepts `phone` on `POST/PATCH /users` and returns it from `GET /users`, and Admin "Add employee" and profile editing include the `phone` field. | Resolved: Admin can create/edit employees with their E.164 phone number, enabling direct mobile sign-in. |
| 2 | **Mobile self-registration is switched off by default.** (open, deferred) | `AUTH_REGISTRATION_ENABLED` must be `true`, and in production the backend answers 503 `AUTH_SMS_UNAVAILABLE` because no SMS provider is wired (`AUTH_SMS_PROVIDER`). Only non-production with `AUTH_SMS_DEV_FALLBACK=true` returns a dev code. Onboarding in production works through the admin (#1). | Backend: integrate an SMS provider (decision pending). |
| 3 | ~~(Resolved) New employees have 0 vacation days.~~ | Resolved: Settings → Company has "Default vacation days per year" (`company_settings.settings.defaultVacationDays`); every new balance year is seeded with it and recorded as an `entitlement` ledger entry. Owners adjust individual balances on the employee page ("Adjust leave days"). Existing balances are not changed retroactively. | — |
| 4 | ~~(Resolved) Material catalogue can't be filled from the admin.~~ | Resolved: `POST /materials`, `PATCH /materials/:id` (optimistic `version`), `POST /materials/:id/stock-adjustments` (restock or stock-count correction), `DELETE /materials/:id` (archive) and `POST /materials/:id/restore`, owner + manager, all audited. The Materials page has create/edit/stock/archive and an Archived tab. Archived materials disappear from the mobile catalogue; SKUs stay unique including archived ones. | — |
| 5 | ~~(Resolved) Mobile material history is broken regardless of the admin.~~ | Resolved: mobile now calls `GET /materials/consumption` (scoped to the technician's own rows). | — |

Found and fixed while working on the above: leave writes (request, approve, reject, cancel, adjust) wrote to non-existent `audit_log` columns (`before_state`, `after_state`, `created_at`), so every one of them failed against a real database. Chat group creation in `ChatService` had the same problem (`payload`).

### Visibility surprises (data exists but one side can't see it)

Not addressed in this pass (judged low impact).

| # | Where | Effect |
|---|---|---|
| 6 | Project status | Technicians only see projects with status `active`. A project saved as planned/completed/archived is invisible on mobile, so nobody can clock in on it. The admin form defaults to `active`. |
| 7 | Tasks | Mobile lists only tasks **assigned** to the employee (`/tasks/mine`). Tasks created in the admin without an assignee never reach any phone. |
| 8 | Project access | There are no project teams: every technician sees every active project. Per-project assignment is not possible. |
| 9 | Geofence | Clock-in verification uses the project's latitude/longitude/radius, which the admin asks for as raw numbers (no address search or map picker). Wrong coordinates make employees show as not verified on site. The company-wide geofence switch is under Settings → Company. |
| 10 | Chat photo-only messages | The API rejects an empty message body, so the admin sends `📷` as the body when you attach only a photo. Mobile shows that emoji as text next to the image unless it special-cases it. |
| 11 | Employee profile fields | Driver's licence, address and avatar set on mobile are not shown in the admin (the user list doesn't return them). Phone is shown. |
| 12 | Language | Backend-generated notification text exists only in German and English; Chinese users get German. The admin translates notifications itself by type, mobile push text comes from the backend. |

### Real-time

| # | Where | Effect |
|---|---|---|
| 13 | ~~(Resolved) Chat polls.~~ | Resolved: `/api/events` is a Server-Sent Events relay in the admin server. It opens the backend's `/chat` and `/presence` Socket.IO namespaces with the session token (no backend CORS, tokens stay in httpOnly cookies) and forwards change signals; chat refetches immediately. Polling remains as a 30 s fallback (4–6 s if the stream is down). A stream is recycled every 10 minutes so token rotation and revocation apply. |
| 14 | ~~(Resolved) Badges refresh every 30 s.~~ | Resolved: unread chat counts follow chat events; absences, notifications and pending approvals have no socket source and poll every 15 s while the tab is visible. |
| 15 | ~~(Resolved) Pages don't auto-refresh.~~ | Resolved: Overview and Employees reload on presence events; Employees, Absences and Notifications reload when their badge count changes; all of them reload when the tab returns after more than a minute. |
| 16 | Admin push (open, by decision) | The admin gets no browser push notifications; the backend only pushes to mobile devices (Expo). |

### Missing triggers

| # | Where | Effect |
|---|---|---|
| 17 | ~~(Resolved) No notification on new registrations.~~ | Resolved: reaching `pending_approval` (phone verified, or dev auto-verify) emits `employee.registration.pending`; every active owner/manager gets an in-app notification and push. The admin sidebar shows a pending-approvals badge on Employees, and the notification links to Employees → Awaiting approval. |
| 18 | ~~(Resolved) "Pending" filter mixes two states.~~ | Resolved: Employees has separate "Awaiting approval" (`pending_approval`) and "Unverified" (`pending_verification`/`invited`) filters; `?filter=approval` deep-links. |

### Security / session

| # | Where | Effect |
|---|---|---|
| 19 | ~~(Resolved) Deactivated employees keep a working token for 15 min.~~ | Resolved: deactivation, an admin role or password change, password reset and refresh-token theft write a short-lived revocation mark to Redis; the JWT check and both Socket.IO gateways reject affected tokens immediately. Logout ends that session's access token too. A self-service password change ends all *other* sessions and keeps the current one. Fails open: if Redis is unreachable, the old 15-minute behaviour applies and a warning is logged. |
| 20 | Admin-created passwords (open, by decision) | There is no forced change on first sign-in; the password you type is the employee's password until they change it. |
| 21 | ~~(Resolved) Parallel refreshes across admin instances sign the user out.~~ | Resolved: the backend treats a rotated refresh token presented again within `AUTH_REFRESH_REUSE_GRACE_SECONDS` (default 10 s) as a race and issues a sibling token, as long as the session is still alive. Replays after the window, or of tokens revoked by logout, still revoke the whole session. |

## 2. Features removed from the old mock UI (no backend support)

- Register page, email-verification page, reset-code email page, 4-digit OTP page (no admin self-signup; backend sends no email/SMS).
- Material request workflow (no backend concept yet; catalogue editing and consumption logging are live).
- Employee: minimise/GPS toggles (pending product decision on mobile enforcement), delete (deactivate/reactivate replaces delete).
- Settings: subscription plans, invite employees, delete account, company logo/address/VAT, email previews.
- Overview filter badges by employee state (sick, vacation, inactive) – replaced by project status filters plus an "on site" count.
- The "special leave" absence type (backend has vacation, sick and overtime compensation).
- Demo photos and avatars in `public/`.

## 3. Backend capabilities and their admin screens

All of these now have a screen:

- Tasks & Checklists: TaskInspector integrated with backend `GET/POST /tasks`, `PATCH /tasks/:id/status`, `PATCH /tasks/:id/assign`, checklist CRUD, and technician documentation photos. Fake localStorage tasks removed.
- Project Assignments: Drag-and-drop and roster menus integrated with backend `POST/PATCH /projects/:id/assignments`. Fake localStorage employee assignments removed.
- Documents Management: DocumentsView integrated with backend `GET /documents/folders`, `POST/PATCH/DELETE /documents/folders`, upload via BFF (`POST /documents/upload-url` + PUT + confirm), presigned download URL, and `POST /documents/:id/send-to-client`.
- Job Titles: Settings → Job titles (owner/manager) integrated with backend `/admin/job-titles` (create, update, delete).
- Driver's License: Persisted in `users.driver_license`, exposed in `GET/PATCH /users/:id`, and editable in EmployeeProfileModal / EmployeeEditModal.
- Material Consumption: ProjectMaterialsModal integrated with backend `GET/POST /materials/consumption` (real logging, fake seeded requests removed).
- Grant/adjust leave days: employee page → "Adjust leave days" (owner).
- Cost rates per employee: employee page → "Cost rates" (owner). Job-costing CSV reports `EXPORT_MISSING_RATE` until a rate covers every worked day.
- Vehicles and vehicle assignments: Settings → Vehicles (owner edits vehicles; owner/manager assign drivers).
- Client edit/delete: Settings → Clients.
- Timesheet finalize: Settings → Timesheets (employees confirm on the phone; managers finalize).
- Sync conflicts: Settings → Sync conflicts (resolve or dismiss with a note).
- Group chats: Messages → New chat → Group; members are managed from the chat header. Messages can be deleted (hover a message).
- Inserting a missing time segment: day editor → "Add a missing segment". Only works on days that already have a shift; a day without any clock-in can't be created from the admin.

## 4. Technical limits

- `GET /users`, `/projects`, `/materials`, `/clients` return everything with no pagination or search; filtering is client-side. Fine for a single company; revisit past a few thousand rows.
- Time entries are fetched in pages of 200 up to 2,000 per employee and month; the table warns above that. Absences load every pending request; decided requests are limited to the latest 100.
- The day editor interprets times in the company timezone (Settings → Company).
- DATEV exports fail with `EXPORT_DATEV_SPECS_PENDING` and are shown as unavailable.
- Password-reset emails are not sent. Outside production the reset code is returned and used directly; in production the user must ask an admin.
- Chat images and PDF/CSV exports need the R2 variables on the backend; without them uploads and exports fail.
- Storage-key and download links are short-lived (exports: 5 minutes).
- The admin dev server runs on port 3001 so it doesn't clash with the backend on 3000.
- Admin dependencies are managed with pnpm (`pnpm-lock.yaml`); `package-lock.json` is stale.

## 5. Verification status

- Backend: `tsc` clean; unit tests pass (new tests for leave seeding, material management, session revocation, refresh races and registration events). E2E tests against a live database were not run.
- Admin: `tsc`, ESLint and `next build` pass. The SSE relay was smoke-tested against a mock Socket.IO backend (events relayed, message bodies not forwarded, 401 on a bad session, sockets closed on disconnect).
- Mobile: one-line URL change; not type-checked (dependencies not installed).
- Not run: login, every mutation, chat/uploads, exports and the admin ↔ phone round trips against a real backend. Treat the first run against a real backend as the test.
