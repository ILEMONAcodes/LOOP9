# Lulu OIDC test harness (FastAPI + Next.js)

A minimal example relying party for testing the central Lulu OIDC provider. The FastAPI backend performs OIDC; Next.js is only a small UI. Start with the [backend README](backend/README.md), then the [frontend README](frontend/README.md).

## Quick architecture

```text
Browser / Next.js (localhost:3000)
    |  navigates to /auth/login; uses credentialed fetch for local session
    v
FastAPI relying party (localhost:8000)
    |  discovery + /oauth/authorize redirect
    v
Central Lulu FastAPI OIDC provider
    |  /oauth/token (server-to-server; client_secret_basic + PKCE)
    |  /.well-known/jwks.json (RS256 ID token verification)
    |  /userinfo (optional profile retrieval)
    |  /auth/backchannel-logout (central -> relying party)
    v
Separate test database (SQLAlchemy models in backend/app/models.py)
```

## Files

- `backend/app/models.py`: SQLAlchemy models only; no migrations and no automatic table creation.
- `backend/app/main.py`: FastAPI routes for login, callback, local session inspection, local logout, protected resource and backchannel logout.
- `backend/app/oidc.py`: OIDC discovery, PKCE, token exchange and validation helpers.
- `backend/scripts/generate_client_config.py`: creates a random client secret and the matching central `OIDC_CLIENTS_JSON` entry.
- `frontend/`: minimal Next.js UI with Login, Check Session, Protected API and Local Logout buttons.

Read the backend instructions carefully for merging the generated client entry into the central project's existing `OIDC_CLIENTS_JSON`. The central service must be able to reach the backchannel URL if you want to test global logout.
