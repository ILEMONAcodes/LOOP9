# Counted — Time Tracking Platform

A full-stack time tracking system for field teams: clock in/out, breaks, driving time, leave management, project materials, and real-time admin visibility. Built as a monorepo with a NestJS backend, Next.js admin dashboard, and Expo/React Native mobile app.

---

## 🏗 Architecture

```
timetracking/
├── backend/           # NestJS API (TypeScript, PostgreSQL, Prisma, Socket.IO)
├── admin/             # Next.js 16 Admin Dashboard (React Server Components, Server Actions)
├── mobile/            # Expo/React Native Mobile App (Expo Router, file-based routing)
├── oidc-test-harness/ # OIDC/IAM test harness for auth integration
└── docs/              # Architecture & API documentation
```

### Communication Flow

```
┌─────────────┐     HTTPS      ┌─────────────┐
│   Mobile    │ ─────────────► │   Backend   │
│  (Technicians)               │  (NestJS)   │
└─────────────┘                └──────┬──────┘
                                     │
                    ┌──────────────────┼──────────────────┐
                    │                  │                  │
                    ▼                  ▼                  ▼
             ┌─────────────┐    ┌─────────────┐    ┌─────────────┐
             │   Admin     │    │  WebSocket  │    │   Redis     │
             │ (Managers)  │    │  (Socket.IO)│    │  (Pub/Sub)  │
             └─────────────┘    └─────────────┘    └─────────────┘
```

- **Mobile → Backend**: REST + offline-first sync queue (`/api/v1/sync/batch`)
- **Admin → Backend**: Server-side only (Next.js Server Actions/Route Handlers), Bearer tokens in httpOnly cookies
- **Real-time**: Socket.IO namespaces (`/chat`, `/presence`) relayed via Admin SSE (`/api/events`)

---

## ✨ Core Features

| Domain | Capabilities |
|--------|--------------|
| **Time Tracking** | Clock in/out, breaks, driving; state machine (`working` → `break` → `driving` → `stopped`); offline queue with conflict resolution |
| **Leave Management** | Full/half-day (AM/PM) allocations; approval workflow; **blocks work transitions during approved leave** (`EMPLOYEE_ON_LEAVE`) |
| **Projects & Materials** | Project CRUD; material categories/entries with quantities; employee assignments |
| **Geofencing** | GPS validation on clock-in/out; configurable radius per project |
| **Chat & Presence** | Project-scoped chat; online/offline presence via Socket.IO |
| **Auth** | JWT access/refresh tokens; OIDC/IAM integration; role-based (`owner`, `manager`, `technician`) |
| **Admin Dashboard** | Live shift view; leave approvals; project/material management; notifications |

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|------------|
| **API** | NestJS 10, TypeScript, Prisma ORM, PostgreSQL |
| **Realtime** | Socket.IO (chat, presence), Server-Sent Events (admin relay) |
| **Auth** | JWT (HS256), OIDC/OAuth2, httpOnly cookies |
| **Admin** | Next.js 16 (App Router), React Server Components, Server Actions, Tailwind CSS |
| **Mobile** | Expo 51, React Native, Expo Router, TypeScript |
| **Infra** | Docker Compose (local), Render/Railway (prod), Redis (caching/pubsub), Cloudflare R2 (storage) |
| **Testing** | Vitest (unit), Playwright (e2e admin), custom in-memory DB (backend e2e) |

---

## 🚀 Quick Start

### Prerequisites
- Node.js 20+, pnpm 9+, Docker (for Postgres/Redis)
- iOS Simulator / Android Emulator (for mobile)

### 1. Backend
```bash
cd backend
cp .env.example .env.local   # fill DATABASE_URL, REDIS_URL, JWT secrets
npm install
npm run db:migrate
npm run seed:owner
npm run start:dev            # http://localhost:3000
```

### 2. Admin Dashboard
```bash
cd admin
cp .env.example .env.local   # API_URL=http://localhost:3000
pnpm install
pnpm dev                     # http://localhost:3001
```

### 3. Mobile App
```bash
cd mobile
npm install
npx expo start               # Scan QR with Expo Go or run on simulator
```

### 4. All Services (Docker)
```bash
docker compose up -d         # Postgres, Redis, backend, admin
```

---

## 📁 Key Documentation

| File | Purpose |
|------|---------|
| [`docs/backend/LEAVE_WORK_RESTRICTIONS.md`](docs/backend/LEAVE_WORK_RESTRICTIONS.md) | Leave-blocking work transitions spec |
| [`admin/admin-integration.md`](admin/admin-integration.md) | Screen-by-screen API mapping |
| [`admin/limits.md`](admin/limits.md) | Current backend limitations |
| [`plan.md`](plan.md) | Implementation roadmap |
| [`IMPLEMENTATION_PROGRESS.md`](IMPLEMENTATION_PROGRESS.md) | Feature completion tracker |

---

## 🔐 Environment Variables

### Backend (`.env.local`)
```env
DATABASE_URL=postgresql://user:pass@localhost:5432/counted
REDIS_URL=redis://localhost:6379
JWT_ACCESS_SECRET=32+char-random-string
JWT_REFRESH_SECRET=32+char-random-string
CORS_ORIGINS=http://localhost:3001
# Optional: Cloudflare R2 for exports/chat images
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=
```

### Admin (`.env.local`)
```env
API_URL=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:3000
```

---

## 🧪 Testing

```bash
# Backend
cd backend
npm run test           # Unit tests
npm run test:e2e       # E2E (in-memory DB)

# Admin
cd admin
pnpm test              # Playwright e2e
pnpm lint              # ESLint
pnpm typecheck         # TypeScript

# Mobile
cd mobile
npx expo lint
npx tsc --noEmit
```

---

## 📦 Deployment

| Service | Platform | Notes |
|---------|----------|-------|
| Backend | Render / Railway | Auto-migrates on start; `npm run start:prod` |
| Admin | Vercel | Server Actions need Node runtime; configure `API_URL` |
| Mobile | EAS Build | `eas build --platform all`; OTA updates via `eas update` |

---

## 🤝 Contributing

1. Fork → feature branch → PR
2. Run lint/typecheck/tests before pushing
3. Conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`)
4. Update relevant docs (`admin-integration.md`, `limits.md`, etc.)

---

## 📄 License

Proprietary — internal use only.

---

## 👥 Team

- **Backend**: NestJS, Prisma, PostgreSQL, Socket.IO
- **Admin**: Next.js 16, RSC, Server Actions, Tailwind
- **Mobile**: Expo, React Native, Expo Router

---

*Built for field teams who need reliable time tracking, leave management, and project visibility — online and offline.*