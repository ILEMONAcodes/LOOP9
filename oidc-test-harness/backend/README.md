# FastAPI OIDC test relying party

This is a small **OIDC client / relying party** for testing the central Lulu FastAPI identity provider. It is not another identity provider.

## 1. Register this client in the central Lulu project

From this folder, generate a client secret and central registry JSON:

```bash
python scripts/generate_client_config.py
```

Run this once and securely save the output. Running it again generates a different secret, so you would need to update both the test backend `.env` and the central registry digest together.

The script prints two things:

1. A raw secret. Put that value in this project's `OIDC_CLIENT_SECRET`.
2. A JSON client entry. Merge that entry into the central project's `OIDC_CLIENTS_JSON` setting.

The default central registry entry has this shape (the hash is generated, not a literal):

```json
{
  "oidc-test": {
    "client_secret_sha256": "<SHA256_OF_RAW_CLIENT_SECRET>",
    "redirect_uris": ["http://localhost:8000/auth/callback"],
    "scopes": ["openid", "profile", "email"],
    "backchannel_logout_uri": "http://localhost:8000/auth/backchannel-logout"
  }
}
```

If your central project's settings currently contain other clients, **merge** this object into the existing JSON object; do not replace the other clients. The central OIDC code compares `client_secret_sha256` to SHA-256 of the raw secret and requires an exact redirect URI match.

Set the central project's `OIDC_CLIENTS_JSON` environment variable to a valid JSON object, restart the central API, and confirm its discovery document and JWKS are reachable.

For a central `.env` file, the value is one JSON string (replace the digest with the generated value):

```dotenv
OIDC_CLIENTS_JSON='{"oidc-test":{"client_secret_sha256":"<GENERATED_SHA256_DIGEST>","redirect_uris":["http://localhost:8000/auth/callback"],"scopes":["openid","profile","email"],"backchannel_logout_uri":"http://localhost:8000/auth/backchannel-logout"}}'
```

If other clients are already registered, keep them in the same JSON object alongside `oidc-test`.

### Important about localhost backchannel logout

The central server must be able to make an HTTP request to `http://localhost:8000/auth/backchannel-logout`. If the central API is running on another computer/container/host, its `localhost` is not your laptop. In that case, expose the FastAPI test app using a trusted HTTPS tunnel or deploy it on a reachable test hostname, then register that exact HTTPS callback and backchannel URL. If you only want to test login first, omit `backchannel_logout_uri`; add it once the callback is reachable.

## 2. Configure the FastAPI test app

```bash
cp .env.example .env
```

Set these values:

- `OIDC_ISSUER`: exact public issuer from the central discovery document (including any API path prefix).
- `OIDC_CLIENT_ID`: same client ID used in the central registry.
- `OIDC_CLIENT_SECRET`: raw secret printed by the generator, not its hash.
- `OIDC_REDIRECT_URI`: must exactly match the central registry.
- `DATABASE_URL`: your separate test database.

Use `localhost` consistently for both frontend and backend during local testing (do not mix `localhost` and `127.0.0.1` in browser URLs/cookies). If the central issuer is mounted behind a path prefix, include that prefix in `OIDC_ISSUER` exactly as shown by its discovery document.

The test backend uses a local session cookie. `SESSION_COOKIE_SECURE=false` is only for plain HTTP localhost development. Use HTTPS and set it to `true` outside local development.

## 3. Install dependencies and prepare the database

```bash
python -m venv .venv
# Windows: .venv\\Scripts\\activate
source .venv/bin/activate
pip install -r requirements.txt
```

Create/apply your own migrations for the models in `app/models.py`. This project deliberately does **not** call `Base.metadata.create_all()` and does not include a migration, because database creation is left to your migration workflow.

The models are:

- `TestUser`: local test-app user.
- `ExternalIdentity`: stable `(issuer, subject)` mapping to the local user.
- `OIDCTransaction`: temporary state, nonce and PKCE verifier for one login attempt.
- `LocalSession`: local cookie session linked to the central `sid`.
- `BackchannelLogoutEvent`: replay/idempotency record for logout notifications.

## 4. Run FastAPI

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Check `http://localhost:8000/health`.

## 5. Test login

Open this URL in a browser:

```text
http://localhost:8000/auth/login
```

The browser is redirected to the central `/oauth/authorize`. Sign in using an existing, fully onboarded central Lulu account. The central service redirects back to `/auth/callback`, where the FastAPI client:

1. validates browser-bound `state`;
2. exchanges the one-time code at `/oauth/token` using HTTP Basic client authentication and PKCE;
3. validates the RS256 ID token using the central JWKS;
4. checks issuer, audience, expiry, nonce and session ID;
5. calls `/userinfo` and checks that its `sub` matches the ID token;
6. creates/retrieves a local user and creates its own local session.

The callback redirects to `http://localhost:3000` and sets `oidc_test_session` as an HttpOnly cookie. No central refresh token is issued or stored by this test app.

## 6. Logout tests

- `POST http://localhost:8000/auth/logout` ends only this test app's local session. It does not end the central Lulu SSO session.
- To test global logout, sign into the test app, then trigger the central project's global revoke-all action for the same user. The central service should POST a signed `logout_token` to `/auth/backchannel-logout`. The matching local session is revoked.
- `GET /auth/me` reports local authentication state.
- `GET /api/protected` is an example protected endpoint.

## 7. Endpoints in this test app

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/auth/login` | Start OIDC Authorization Code + PKCE |
| GET | `/auth/callback` | Exchange code, validate tokens and create local session |
| GET | `/auth/me` | Return current local user/session |
| POST | `/auth/logout` | Local-only logout |
| GET | `/api/protected` | Example endpoint protected by local session |
| POST | `/auth/backchannel-logout` | Receive central global logout notification |

## 8. Security and scope notes

- The raw client secret exists only in the FastAPI backend `.env`; never put it in Next.js `NEXT_PUBLIC_*` variables or browser code.
- Local session tokens are opaque; only their SHA-256 hashes are stored in the database.
- ID tokens are verified with RS256 and the central JWKS; do not trust decoded-but-unverified JWT claims.
- PKCE uses S256. State is tied to an HttpOnly browser cookie and a one-time database transaction.
- There is no refresh-token flow. The central provider's current token endpoint returns a short-lived opaque access token and an ID token, not a central refresh token.
- The test application does not call the central API on every protected request. Explicit central global logout is propagated through the backchannel endpoint. The current central implementation does not send a backchannel event merely because its Redis session naturally expires; a local test session can therefore remain valid until its own expiry unless you add an expiry/revalidation policy.
- This is a deliberately small integration harness, not a production-ready multi-tenant authorization system. It does not implement organization selection, module entitlements, Billing roles, consent screens, account linking or production-grade session rotation/CSRF policy.
