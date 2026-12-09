# Admin Backend Integrations — Open Items

A living record for the admin dashboard. Everything shipped and integrated has
been **removed** from this file; only pending decisions and future backend
work stay here, together with recent integration notes whose contract is worth
recording.

## Recently integrated (recorded for the contract, work complete)

### Chat room lookup (backend + admin — Complete)

- New endpoint `GET /chat/projects/:projectId/room` (owner/manager guarded,
  `backend/src/modules/chat`): returns `{ id }` for the project's existing
  `project_group` room, otherwise `404 { code: 'PROJECT_ROOM_NOT_FOUND' }`.
- Lookup-only: unlike the legacy find-or-create-on-click, it never creates a
  room or seats anyone. The on-click auto-create behavior was removed from the
  admin; the action is `findProjectRoomAction` in
  `admin/src/lib/actions/chat.ts`, unit-tested in `chat.service.spec.ts`.
- Product rule: every "nothing there" case surfaces a friendly empty state —
  e.g. the project-card chat button pops "No active group chat for this
  project" (`dashboard.projectCard.noChat`, en/de/zh).
- The teammate branch also shipped a backend-only escape hatch
  `POST /chat/projects/:projectId/room` (creates a missing group room for
  legacy projects). The admin intentionally does **not** call it: new projects
  get their room auto-created in the same transaction as the project
  (`admin.service.ts createProjectRoom`, §4), and legacy misses surface the
  plain empty-state popup. The POST stays available to future surfaces.

### Notifications as a modal (admin — Complete)

- The top-bar bell (beside the language switcher) opens the notifications list
  in a cancelable modal (`DashboardShell.tsx` +
  `notifications/NotificationsModalContent.tsx`) instead of navigating. It
  lazy-loads its first page through the existing `/api/notifications` route
  handler and reuses `NotificationsView` unchanged.
- The `/dashboard/notifications` page remains for direct URL visits.

### Screenshot 219 project cards (admin — Complete)

- `admin/public/Screenshot (219).png`, design note in
  `admin/docs/screenshot-219-project-cards.md`.

### Screenshot 218 project form (admin — Complete)

- Client / Add-client, Site access and the Status **control** were removed from
  `ProjectForm.tsx` (the Figma form has none of them). Backend contract is
  unchanged: `clientId` and `accessInstructions` stay optional DTO fields and
  are simply not edited by the form anymore (editable status isn't surfaced; a
  new project is created as active/`planned` per the backend default path).

## Open items

### QR code — admin-side only, not wired in the backend

The share QR shown on the post-creation page and in the project overview is
generated purely client-side in the admin (`ProjectQR.tsx`, `qrcode` dep) and
encodes the mobile deep link `counted-tech://project/{id}` (scheme from
`mobile/app.json`). Verified: **no QR, share or join endpoints exist anywhere
in `backend/src/modules`** — the backend serves plain project CRUD only, and
that is sufficient for the current behavior. If the QR someday needs a real
backend guarantee (rotating share token, join endpoint, deep-link validation),
add e.g. `GET /projects/:id/share`. Mobile app: untouched.

### Pricing semantics (§6 open decision)

The document leaves net/gross, per-worker and per-invoice-run interpretation of
`projects.unit`, `price_per` and `eur_per_hour` unresolved. Storage +
validation only; no amount semantics are imposed.

### Reminder delivery (§6 open decision)

`projects.reminder_date` is stored and validated, but no notification fires:
the notifications module has no reminder/scheduled-notification consumer
today. Wiring the reminder into the existing notification pipeline remains
open work.

### Per-project notifications (future backend work)

`GET /notifications` filters only by `userId`, `unreadOnly` and cursor
(`notifications.service.ts listNotifications`); no notification payload
carries a `project_id` today. If project-scoped notifications are ever
wanted: add an optional `projectId` filter (e.g. `data->>'projectId'`) plus a
producer that stamps it.
