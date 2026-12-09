# Screenshot 219 — Project Cards, Chat Empty State, QR Flow, Complete Overview

Change request captured from the user (senior-frontend-engineer write-up), with the
decisions already confirmed in planning. Reference: `admin/public/Screenshot (219).png`.

## Summary of requirements (user prompt, consolidated)

1. **Make the project card exactly like screenshot 219.** All cards get the full
   design — task badges, the four colored member-state count badges, and the
   icon row (chat · materials · overview · edit · calendar).
2. **3-column grid on PC even with only 2 cards** — the third cell stays empty.
3. **Project overview shows everything from the edit tab plus the tasks** —
   every screenshot-218 field rendered read-only, plus the task list.
4. **Match the backend for Active / Inactive / Vacation / Absent.** The counts
   show in their respective (colored) badges on each card; clicking a badge
   lists the project members behind the number. Every feature must have a
   graceful "No …" empty state — e.g. chats: "No active group chat for this
   project" (en/de/zh under `dashboard.projectCard.noChat`).
5. **Clicking chat on a project without a group room** (never created, or
   existed before the update) → popup "No active group chat for this project".
   The old find-or-create-on-click behavior was removed: chat is now
   lookup-only (`ProjectRoomNotFound` → popup).
6. **QR code after creating a project** — dedicated confirmation page
   (`/dashboard/projects/created/[id]`) with: share QR code + "Go home".
   Same QR also in the project overview modal.

## Decisions confirmed

- All cards full design (plain cards in the shot are just placeholders).
- QR encodes a **mobile deep link**: `counted-tech://project/{id}` (scheme from
  `mobile/app.json`). Mobile app is untouched — it adopts the target route later.
- Post-creation step is a **dedicated page**, not a modal.
- Stat tiles at the top already open member modals on click; per-project state
  lives on the cards themselves.

## Backend contract

New endpoint (owner/manager guarded, `backend/src/modules/chat`):

```
GET /chat/rooms/projects/:projectId/room   → controller: GET /chat/projects/:projectId/room
200 { id } | 404 { code: 'PROJECT_ROOM_NOT_FOUND' }
```

Lookup-only — never creates a room or joins anyone. Admin server action:
`findProjectRoomAction(projectId)` in `admin/src/lib/actions/chat.ts`.

## Empty states ("No …" pattern, en/de/zh)

| Feature | Copy |
|---|---|
| Card chat button (404) | popup: `noChat` |
| Overview modal chat card | `noChat` / `chatAvailable` |
| Overview modal members | `noMembers` |
| Tasks | `taskManager.noTasks` (existing) |
| Materials modal | `consumptionEmpty` (existing) |
| Schedule | em-dash placeholder |

Tile/definitions kept in sync with the backend:
Vacation = calendar rows of type `vacation` **or** `overtime_compensation`
(backend `LeaveType`); Absent = `sick`/`absence` rows, radar `on_leave` fallback.

## File map

| Concern | File |
|---|---|
| Cards, grid, badges, chat popup | `admin/src/app/[lang]/dashboard/OverviewView.tsx` |
| Read-only overview (all edit fields + tasks + QR + chat state) | `admin/src/app/[lang]/dashboard/components/ProjectOverviewModal.tsx` |
| QR generation + deep link | `admin/src/app/[lang]/dashboard/components/ProjectQR.tsx` (`qrcode` npm dep) |
| Post-creation page | `admin/src/app/[lang]/dashboard/projects/created/{page.tsx,ProjectCreatedView.tsx}` |
| Single-project fetch | `getProjectAction` in `admin/src/lib/actions/projects.ts` |
| Chat lookup action | `findProjectRoomAction` in `admin/src/lib/actions/chat.ts` |
| Chat lookup endpoint + tests | `backend/src/modules/chat/chat.{service,controller,service.spec}.ts` |
| i18n | `admin/src/dictionaries/{en,de,zh}.json` → `dashboard.projectCard.{noChat,noChatTitle,noMembers,noMaterials,qrTitle,qrHint,shareQr,goHome,chatAvailable}` |

## Acceptance checklist

- [x] Grid renders 3 columns from md up; 2 cards leave the third cell empty
- [x] Every card with a roster shows the 4 colored count badges (green/red/orange/purple); clicking opens that member list
- [x] Chat button without a room → "No active group chat for this project" popup (no auto-create)
- [x] Overview modal shows status, code, client, work type, address, access, pricing, dates, schedule (+ timecalculation), current & former members, tasks, chat state, QR
- [x] Creating a project lands on the QR confirmation page with "Share QR code" (download) and "Go home"
- [x] Every empty bucket has a "No …" state in all three languages
- [x] Backend lookup endpoint unit-tested (reject/404/returns-id)
