# Counted admin dashboard

Next.js 16 admin web app for the NestJS backend in `../backend`. There is no mock data: every screen reads and writes the real API
See [`admin-integration.md`](./admin-integration.md) for the integration plan and screen-by-screen mapping



## How it talks to the backend

- The browser never calls the backend. Server Components, Server Actions and Route Handlers (`src/app/api/*`) call it with the user's Bearer token (`src/lib/api/server.ts`).
- Tokens live in httpOnly cookies (`lulu_at`, `lulu_rt`). `src/proxy.ts` refreshes the access token before dashboard pages render; Server Actions and Route Handlers refresh on a 401.
- Only `owner` and `manager` accounts can sign in. Technicians use the mobile app.
- Live updates: `/api/events` is a Server-Sent Events relay. The admin server opens the backend's Socket.IO namespaces (`/chat`, `/presence`) with the session token and forwards change signals; the browser refetches through the normal routes. Polling stays on as a slower fallback. Notifications, absences and approvals have no socket source and are polled every 15 s via `/api/badges`.
- Package manager: pnpm (`pnpm install`). `package-lock.json` is stale.

## Setup

1. Backend (`../backend`): create `.env.local` (repo root or `backend/`) with `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET` (32+ chars). For chat images and PDF/CSV exports also `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL`.
2. Backend: `npm run db:migrate && npm run seed:owner && npm run start:dev` (listens on `:3000`). The seeded owner is `owner@localhost.test` / `LocalDevOwner123!` unless `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` are set.
3. Admin: copy `.env.example` to `.env.local` (`API_URL=http://localhost:3000`), then `npm run dev` → <http://localhost:3001>.

No `CORS_ORIGINS` or storage-bucket CORS is needed because all requests are server-side.

## Known limits (backend)

See [`limits.md`](./limits.md) for the full, current list. In short:

- Job titles, project teams/shifts and subscriptions don't exist in the API.
- Password-reset emails/SMS aren't sent by the backend; outside production the reset code is returned to the forgot-password page.
- DATEV exports are not available yet (`EXPORT_DATEV_SPECS_PENDING`).
- `/users`, `/projects`, `/materials`, `/clients` are unpaginated (filtering is client-side).



