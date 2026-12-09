> **Status (implemented):** all screens below now use the live backend. Deviations from the original plan: dev port is 3001 (backend keeps 3000); the dashboard overview filters projects by status instead of presence; see `README.md` for setup and known limits.

# Plan: Replace all mock data in `admin/` with the real NestJS backend

## Context
`admin/` (Next 16.4.2, `cacheComponents: true`) is a fully mocked UI: no `fetch`, no auth, state lives in `useState` and `dashboard/data/{admin,projects}.ts`. The backend (`backend/`, NestJS, `/api/v1`, Bearer JWT, HS256 15 min access / 30 d rotating refresh, roles `owner|manager|technician`) is mostly implemented. Goal: every admin screen reads/writes real data. Decisions made with the user:
- **Backend gaps: wire only what exists.** No backend changes. Unsupported UI is removed or hidden.
- **Session: httpOnly cookies through a Next BFF** (server-side calls to the backend with the Bearer token).
- **Dev target: local backend on :3000.**

AGENTS.md warns this Next has breaking changes → before coding, read in `node_modules/next/dist/docs/01-app/`: `02-guides/authentication-with-cache-components.md`, `01-getting-started/16-proxy.md`, `15-route-handlers.md`, `06-fetching-data.md`, `07-mutating-data.md`, `02-guides/server-actions.md`, `data-security.md`.

## Environment / things the user must provide
**admin/.env.local** (new, plus committed `admin/.env.example`):
- `API_URL=http://localhost:3000` — server-only (no `NEXT_PUBLIC_`); the browser never talks to the backend, so **no `CORS_ORIGINS` needed** and no R2 bucket CORS.

**backend/.env.local** (or repo-root `.env.local`; backend must be running):
- `DATABASE_URL` (Neon, with PostGIS + citext), `REDIS_URL` (**required**, app won't boot without it), `JWT_ACCESS_SECRET` (≥32 chars).
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL` — only for chat/task images and PDF/CSV exports.
- Seed first login: `npm run seed:owner` (defaults `owner@localhost.test` / `LocalDevOwner123!`, override with `SEED_ADMIN_EMAIL/PASSWORD`).
- Nothing sends email/SMS: password-reset token is only returned when `NODE_ENV!=production`.

## Backend facts that shape the design
- No response envelope; errors are `{code,message?}` or Nest default `{statusCode,message}`; lists mostly unpaginated arrays (users, projects, materials, exports); cursor `{items,nextCursor,hasMore}` for tasks/leave/notifications; chat uses `{data,nextCursor}` by seq.
- Mixed casing: rows are snake_case, `/auth/me` and `/time/entries` camelCase. DTOs use `forbidNonWhitelisted` → send only known fields.
- Socket.IO gateways (`/chat`, `/presence`) have **no CORS** and notifications have no socket → use **polling** via the BFF (no backend change).
- Admin web roles = `owner` + `manager` only; reject `technician` at login.
- Statuses to show for users: `invited, pending_verification, pending_approval, active, deactivated`.

## Architecture (new files under `admin/src/`)
- `lib/api/server.ts` (`server-only`): `apiFetch(path, init)` — reads tokens from cookies, adds Bearer, on 401 does one refresh (`POST /auth/refresh`), rewrites cookies, retries; throws typed `ApiError {status, code, message}`. Request-scoped dedupe via React `cache`.
- `lib/session.ts`: set/clear cookies `at` (maxAge 900) and `rt` (30 d), `httpOnly`, `sameSite=lax`, `secure` in prod, `path=/`. `getCurrentUser()` = `GET /auth/me` (cached per request), enforces role owner/manager (data access layer per `data-security.md`).
- `proxy.ts`: keep locale redirect; add optimistic cookie-presence redirect: `/{lang}/dashboard/**` → login without `rt`; login/forgot pages → dashboard with `rt`. (Real verification stays in the DAL, not the proxy.)
- `lib/api/types.ts` + per-domain modules (`users.ts, projects.ts, tasks.ts, leave.ts, time.ts, materials.ts, chat.ts, notifications.ts, exports.ts, company.ts, media.ts`) with typed readers and small mappers to UI models (snake→camel).
- Mutations: Server Actions in `app/[lang]/dashboard/**/actions.ts` (+ `revalidatePath`/tags); return `{ok}|{error:code}`; client shows localized message from dictionary `errors.<CODE>` (fallback generic).
- Route handlers under `app/api/` (matcher already excludes `api` from locale redirect) for client-driven things: `chat/*` and `notifications/*` polling endpoints, `media/upload` (server does `upload-url` → PUT to R2 → `confirm`, so no R2 CORS), `exports/[id]` polling + download redirect.
- `cacheComponents`: authenticated pages are dynamic — wrap cookie-reading components in `<Suspense>` with `loading` skeletons; drop `generateStaticParams` from `employees/[id]` and `projects/[id]`; add `loading.tsx`/`error.tsx`/`not-found.tsx` for dashboard.
- Dashboard layout: convert to a server layout fetching `/auth/me` + unread counts, passing to client shell (Sidebar/MobileTabBar badge counts become real; polled refresh).
- Delete `dashboard/data/admin.ts` and `dashboard/data/projects.ts` at the end; keep pure helpers (`interpolate`, `ui.tsx`).

## Screen-by-screen mapping
| Screen | Real source | Notes / Integrations |
|---|---|---|
| **Login** | `POST /auth/login` (email only for admins) → cookies → `/dashboard`; map codes `AUTH_INVALID_CREDENTIALS/PENDING_*/ACCOUNT_DEACTIVATED` | — |
| **Register, email-verification, reset-code-email, verify-code** | Admin self-signup doesn't exist (single tenant; `register` is for technicians by phone) | Remove pages + links; drop 4-digit OTP flow |
| **Forgot / reset password** | `POST /auth/password/reset-request` → `reset-confirm {token,newPassword≥12}`; dev shows returned token, prod shows "contact admin / email not configured" notice | Min password length 12 chars aligned with backend |
| **Logout dialog** | `POST /auth/logout` + clear cookies | — |
| **Overview** | `/projects`, `/presence`, `/tasks?projectId`, `/projects/:id/assignments` (real drag/move/remove assignment server actions), employee timesheet panel | Fake localStorage employee moves replaced by real assignments |
| **Employees list** | `GET /users` (phone, avatar, driver_license now supported), `/presence` for live status, `pending_approval` tab with `POST /admin/users/:id/approve`; "Add" = `POST /users` (password≥12) | Driver's license persisted on DB model |
| **Employee detail / timesheet** | `GET /users/:id`, `/time/summary?month&userId`, `/time/entries?from&to&userId`, `/users/:id/leave-balances`; edit/delete a row → `POST /time/corrections`; month/year selects really query; PDF → `POST /exports` `timesheet_pdf` + poll + `download-url`; deactivate/reactivate replaces delete; verification detail `GET /time/entries/:id/verification` | Driver's license persisted & editable in profile |
| **Absences** | `GET /leave/requests` (+ `/leave/calendar` for overlap), `approve`/`reject {decisionNote}`; types vacation / overtime_compensation / sick; surface `FORBIDDEN_SELF_APPROVAL`, `LEAVE_ALREADY_DECIDED` | "special" type, attachments |
| **Materials** | Stock: `GET /materials` (available_quantity, unit_price, category); `GET/POST /materials/consumption` (real consumption logging on projects) | Catalogue CRUD + stock adjustments; fake modal requests removed |
| **Job titles** | `GET/POST/PATCH/DELETE /admin/job-titles` | Fully integrated under Settings → Job titles |
| **Documents** | `GET/POST/PATCH/DELETE /documents/folders`, `GET/DELETE /documents`, BFF upload, download URL, `POST /documents/:id/send-to-client` | Full folder browsing, upload, download, and send-to-client |
| **Messages** | `GET /chat/rooms`, `/chat/directory`, `POST /chat/dm`, `GET/POST /chat/rooms/:id/messages` (clientMessageId=uuid), `POST .../read`, `DELETE /chat/messages/:id`, group `POST /chat/rooms`; images via media BFF route; poll rooms/messages (~5 s, visibility-aware) | online dot (use `/presence`) |
| **Notifications** | `GET /notifications` (cursor), `POST /:id/read`, `read-all`; re-key dictionary templates to backend types (`leave.requested`, `task.assigned`, `time.shift.flagged`, `export.completed`, …); deep-link via `data` | old mock kinds |
| **Projects list/new/edit** | `GET/POST/PATCH/DELETE /projects`: name, code, client, address, valid non-0 coordinates, geofenceRadiusM 25–2000, status, accessInstructions, workType (validated enum), dates, reminder_date; optimistic `version` conflict handling | Valid coordinates required; local workType normalized |
| **Task inspector** | `/tasks` CRUD: create, `PATCH`, `assign`, `status`, checklist CRUD, photos `GET /media/task/:id`; delete = status `cancelled` | Real backend tasks integrated; fake localStorage todos removed |
| **Settings** | Account: `GET/PATCH /auth/me`, `POST /auth/password/change`. Company (owner write): `GET/PATCH /company/settings`. Job titles: `/admin/job-titles`. Vehicles, Clients, Timesheets, Sync conflicts, Audit log `GET /audit-log`, Exports tab | subscription/plans, invite admin, delete account, logo/VAT/address |

## Execution order
1. Read Next docs listed above; add `.env.example`, `lib/api/server.ts`, `session.ts`, error mapping, types.
2. Auth: login, logout, forgot/reset, proxy guard, `getCurrentUser` + role gate; remove dead auth pages.
3. Dashboard shell (server layout, real badges) + `loading/error` boundaries.
4. Read-heavy screens: employees, employee detail/timesheet, absences, materials, projects, overview.
5. Mutations: user create/approve/deactivate, leave decisions, projects CRUD, tasks, corrections, settings.
6. Chat + notifications polling and media upload BFF; exports polling/download.
7. i18n cleanup in `en/de/zh.json` (add `errors.*`, new notification templates, remove dead keys), delete `data/*.ts` and unused demo assets references, remove hardcoded German strings.

## Verification
- Backend: `cd backend && npm run db:migrate && npm run seed:owner && npm run start:dev`; `GET :3000/health/ready` = ok.
- Admin: `npm run lint`, `npx tsc --noEmit`, `npm run build` (catches Cache Components violations).
- Manual E2E in browser (via the run skill): login as seeded owner → create technician → approve a `pending_approval` user (create one through `POST /auth/register` with `AUTH_REGISTRATION_ENABLED=true` + dev SMS fallback) → create project/task → submit a leave request through API → approve in UI → chat DM round-trip with image → notification appears/marked read → timesheet PDF export (needs R2) → logout; confirm refresh-token rotation after >15 min (or set short expiry) and that a technician login is rejected.
- `grep -r "data/admin\|data/projects\|INITIAL_\|SAMPLE_" admin/src` returns nothing.

## Known limits to tell the user
Deactivation takes up to 15 min to cut an existing access token (backend A2 gap); `/users` and `/projects` are unpaginated; reset email/SMS not sent by backend; DATEV export throws `EXPORT_DATEV_SPECS_PENDING`; removed features (job titles, material catalog edits, project team/shifts, subscription) need backend work if wanted later.
