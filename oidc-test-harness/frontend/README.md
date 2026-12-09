Requires Node.js 20.9 or newer.

# Next.js UI

```bash
cp .env.local.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`. The UI offers:

- **Sign in with Lulu**: browser navigates to FastAPI `GET /auth/login`.
- **Check session**: calls `GET /auth/me` with cookies.
- **Call protected API**: calls `GET /api/protected` with cookies.
- **Local logout**: calls `POST /auth/logout`; central SSO remains active.

Only `NEXT_PUBLIC_API_BASE_URL` belongs in this frontend environment. Never put the OIDC client secret in Next.js or a `NEXT_PUBLIC_*` variable.
