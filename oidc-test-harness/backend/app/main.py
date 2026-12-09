from __future__ import annotations

import base64
import logging
import json
from urllib.parse import parse_qs, parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from models import LocalSession, TestUser
from oidc import (
    _now,
    _sha256,
    apply_backchannel_logout,
    build_authorization_url,
    consume_transaction,
    create_local_session,
    exchange_code,
    fetch_userinfo,
    find_or_create_user,
    validate_backchannel_logout,
    validate_id_token,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Lulu OIDC Test Relying Party", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Organization-ID", "X-Bundle-ID", "X-OIDC-Client-ID"],
)

STATE_COOKIE_PREFIX = "oidc_test_state"
RETURN_TO_COOKIE_PREFIX = "oidc_test_return_to"


def _transaction_cookie_name(prefix: str, state: str) -> str:
    """Use state-specific cookies so parallel launches in separate tabs do not collide."""
    return f"{prefix}_{_sha256(state)[:24]}"


def _session_cookie_name(
    client_id: str | None,
    organization_id: str | None,
    bundle_id: str | None,
) -> str:
    """Give each (client, organization, bundle) its own cookie on shared localhost."""
    if not client_id or not organization_id or not bundle_id:
        return settings.SESSION_COOKIE_NAME
    context_hash = _sha256("\x1f".join((client_id, organization_id, bundle_id)))[:24]
    return f"{settings.SESSION_COOKIE_NAME}_{context_hash}"


def _safe_frontend_return_to(value: str | None) -> str:
    """Allow only a local frontend path; never accept an absolute redirect URL."""
    candidate = (value or "/").strip()
    if (
        len(candidate) > 2048
        or not candidate.startswith("/")
        or candidate.startswith("//")
        or "\\" in candidate
        or any(ord(char) < 32 or ord(char) == 127 for char in candidate)
    ):
        return "/"

    parts = urlsplit(candidate)
    if parts.scheme or parts.netloc or not parts.path.startswith("/") or parts.path.startswith("//"):
        return "/"

    return urlunsplit(("", "", parts.path or "/", parts.query, parts.fragment))


def _launch_context_parameter(
    request: Request,
    name: str,
    nested_return_to_params: dict[str, list[str]],
) -> str:
    """Read launch context from direct params or the older nested return_to URL.

    The current frontend sends these values as top-level /auth/login parameters.
    Earlier frontend code only sent return_to, whose query string already held
    organization_id, bundle_id and client_id. Supporting both keeps existing
    browser tabs working without trusting the values: the mother IdP validates
    the user/org/bundle/client relationship during authorization.
    """
    direct_values = request.query_params.getlist(name)
    nested_values = nested_return_to_params.get(name, [])
    if len(direct_values) > 1 or len(nested_values) > 1:
        raise HTTPException(status_code=400, detail=f"Duplicate {name} launch parameter.")

    direct = direct_values[0].strip() if direct_values else ""
    nested = nested_values[0].strip() if nested_values else ""
    if direct and nested and direct != nested:
        raise HTTPException(status_code=400, detail=f"Conflicting {name} launch parameters.")

    value = direct or nested
    if not value:
        raise HTTPException(status_code=400, detail=f"A valid {name} is required.")
    return value


def _encode_return_to(value: str) -> str:
    return base64.urlsafe_b64encode(value.encode("utf-8")).decode("ascii").rstrip("=")


def _decode_return_to(value: str | None) -> str:
    if not value:
        return "/"
    try:
        padded = value + ("=" * (-len(value) % 4))
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return "/"
    return _safe_frontend_return_to(decoded)


def _set_session_cookie(
    response: Response,
    token: str,
    *,
    client_id: str,
    organization_id: str,
    bundle_id: str,
) -> None:
    response.set_cookie(
        key=_session_cookie_name(client_id, organization_id, bundle_id),
        value=token,
        max_age=settings.SESSION_TTL_SECONDS,
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="lax",
        path="/",
    )


def _clear_oidc_transaction_cookies(response: Response, state: str | None) -> None:
    if not state:
        return
    response.delete_cookie(
        key=_transaction_cookie_name(STATE_COOKIE_PREFIX, state),
        path="/auth/callback",
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="lax",
    )
    response.delete_cookie(
        key=_transaction_cookie_name(RETURN_TO_COOKIE_PREFIX, state),
        path="/auth/callback",
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="lax",
    )


def _frontend_redirect(return_to: str = "/", **params: str) -> RedirectResponse:
    base = urlsplit(settings.FRONTEND_URL)
    destination = urlsplit(_safe_frontend_return_to(return_to))

    # Keep the original page's query string, while ensuring callback parameters
    # such as login/auth_error replace any same-named values from that query.
    query = [(key, value) for key, value in parse_qsl(destination.query, keep_blank_values=True)
             if key not in params]
    query.extend((key, value) for key, value in params.items())

    base_path = base.path.rstrip("/")
    destination_path = f"{base_path}{destination.path or '/'}"
    location = urlunsplit((base.scheme, base.netloc, destination_path, urlencode(query), destination.fragment))
    return RedirectResponse(location, status_code=302)


def _active_role_payload(local_session: LocalSession) -> dict[str, object]:
    try:
        bundle_ids = json.loads(local_session.active_role_bundle_access_ids_json or "[]")
    except (TypeError, json.JSONDecodeError):
        bundle_ids = []
    if not isinstance(bundle_ids, list):
        bundle_ids = []
    return {
        "id": local_session.active_role_id,
        "name": local_session.active_role_name,
        "bundle_access_ids": bundle_ids,
        "bundle_access": bundle_ids,
    }


def _get_current_user(request: Request, db: Session) -> tuple[TestUser, LocalSession]:
    requested_organization_id = request.headers.get("x-organization-id")
    requested_bundle_id = request.headers.get("x-bundle-id")
    requested_client_id = request.headers.get("x-oidc-client-id")
    context_fields = (requested_organization_id, requested_bundle_id, requested_client_id)
    if any(context_fields) and not all(context_fields):
        raise HTTPException(status_code=400, detail="Organization, bundle and OIDC client launch context are all required.")

    cookie_name = _session_cookie_name(
        requested_client_id, requested_organization_id, requested_bundle_id
    )
    raw_token = request.cookies.get(cookie_name)
    if not raw_token:
        raise HTTPException(status_code=401, detail="Not signed in to the test application for this launch context.")
    session = db.scalar(
        select(LocalSession).where(
            LocalSession.token_hash == _sha256(raw_token),
            LocalSession.revoked_at.is_(None),
            LocalSession.expires_at > _now(),
        )
    )
    if session is None:
        raise HTTPException(status_code=401, detail="Local session is missing, expired or revoked.")
    user = db.get(TestUser, session.user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="Local user no longer exists.")

    # Existing sessions created before role claims were persisted must re-authenticate.
    # The role is workspace-specific and cannot safely be inferred from TestUser.
    if (
        session.auth_mode not in {"iam", "root"}
        or not session.active_role_id
        or not session.active_role_name
        or not session.active_role_bundle_access_ids_json
    ):
        session.revoked_at = _now()
        db.commit()
        raise HTTPException(
            status_code=401,
            detail="This session predates role-based authorization. Please sign in again.",
        )

    try:
        role_bundle_ids = json.loads(session.active_role_bundle_access_ids_json)
    except (TypeError, json.JSONDecodeError):
        role_bundle_ids = None
    if not isinstance(role_bundle_ids, list) or any(
        isinstance(bundle_id, bool) or not isinstance(bundle_id, int) or bundle_id <= 0
        for bundle_id in role_bundle_ids or []
    ):
        session.revoked_at = _now()
        db.commit()
        raise HTTPException(status_code=401, detail="The stored role authorization is invalid. Please sign in again.")

    role_is_owner = session.active_role_name.strip().casefold() == "owner"
    if (session.auth_mode == "root") != role_is_owner:
        session.revoked_at = _now()
        db.commit()
        raise HTTPException(status_code=401, detail="The stored role does not match the authentication mode. Please sign in again.")

    try:
        active_bundle_pk = int(session.active_bundle_id or 0)
    except (TypeError, ValueError):
        active_bundle_pk = 0
    if active_bundle_pk <= 0 or active_bundle_pk not in role_bundle_ids:
        session.revoked_at = _now()
        db.commit()
        raise HTTPException(status_code=401, detail="The active application is not granted by the stored role. Please sign in again.")

    # Bind every browser request to the exact organization/bundle/client.
    # The selected cookie is already scoped to this context as well.
    if requested_organization_id and (
        requested_organization_id != session.active_organization_id
        or requested_bundle_id != session.active_bundle_id
        or requested_client_id != session.oidc_client_id
    ):
        raise HTTPException(status_code=401, detail="Local session belongs to a different organization, bundle or OIDC client. Re-authentication is required.")
    return user, session


@app.get("/health")
def health():
    return {"status": "ok", "service": "oidc-test-relying-party"}


@app.get("/auth/login")
async def login(request: Request, db: Session = Depends(get_db)):
    """Start Authorization Code + PKCE for the organization/bundle launch context."""
    return_to = _safe_frontend_return_to(request.query_params.get("return_to"))
    nested_params = parse_qs(urlsplit(return_to).query, keep_blank_values=True)
    organization_id = _launch_context_parameter(request, "organization_id", nested_params)
    bundle_id = _launch_context_parameter(request, "bundle_id", nested_params)
    client_id = _launch_context_parameter(request, "client_id", nested_params)
    try:
        authorization_url, state = await build_authorization_url(
            db,
            organization_id=organization_id,
            bundle_id=bundle_id,
            client_id=client_id,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Could not start OIDC login")
        raise HTTPException(status_code=503, detail=f"Could not start OIDC login: {exc}") from exc

    redirect = RedirectResponse(authorization_url, status_code=302)
    redirect.set_cookie(
        key=_transaction_cookie_name(STATE_COOKIE_PREFIX, state),
        value=state,
        max_age=settings.OIDC_TRANSACTION_TTL_SECONDS,
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="lax",
        path="/auth/callback",
    )
    redirect.set_cookie(
        key=_transaction_cookie_name(RETURN_TO_COOKIE_PREFIX, state),
        value=_encode_return_to(return_to),
        max_age=settings.OIDC_TRANSACTION_TTL_SECONDS,
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="lax",
        path="/auth/callback",
    )
    return redirect


@app.get("/auth/callback")
async def callback(request: Request, db: Session = Depends(get_db)):
    """Consume state, exchange code, validate tokens, map user and create local session."""
    state = request.query_params.get("state")
    state_cookie_name = _transaction_cookie_name(STATE_COOKIE_PREFIX, state) if state else None
    return_to_cookie_name = _transaction_cookie_name(RETURN_TO_COOKIE_PREFIX, state) if state else None
    return_to = _decode_return_to(
        request.cookies.get(return_to_cookie_name) if return_to_cookie_name else None
    )

    error = request.query_params.get("error")
    if error:
        message = request.query_params.get("error_description", error)
        redirect = _frontend_redirect(return_to, auth_error=message[:300])
        _clear_oidc_transaction_cookies(redirect, state)
        return redirect

    code = request.query_params.get("code")
    if not code or not state:
        redirect = _frontend_redirect(
            return_to,
            auth_error="Central callback did not contain code and state.",
        )
        _clear_oidc_transaction_cookies(redirect, state)
        return redirect

    try:
        tx = consume_transaction(
            db, state, request.cookies.get(state_cookie_name) if state_cookie_name else None
        )
        if not tx.client_id or not tx.redirect_uri:
            raise HTTPException(status_code=400, detail="OIDC transaction has no stored client configuration. Start login again.")
        tokens = await exchange_code(
            code,
            tx.code_verifier,
            client_id=tx.client_id,
            redirect_uri=tx.redirect_uri,
        )
        id_claims = await validate_id_token(
            tokens["id_token"],
            tx.nonce,
            expected_client_id=tx.client_id,
        )
        profile = await fetch_userinfo(tokens["access_token"], str(id_claims["sub"]))

        # UserInfo is fetched over the back channel too. Ensure it describes the
        # same auth context, selected tenant, bundle and active role as the signed ID token.
        for claim_name in ("active_organization_id", "active_bundle_id"):
            if str(profile.get(claim_name, "")) != str(id_claims.get(claim_name, "")):
                raise HTTPException(status_code=401, detail=f"UserInfo {claim_name} does not match the ID token.")
        for claim_name in ("auth_mode", "role", "active_role"):
            if profile.get(claim_name) != id_claims.get(claim_name):
                raise HTTPException(status_code=401, detail=f"UserInfo {claim_name} does not match the ID token.")

        email = profile.get("email") or id_claims.get("email")
        display_name = profile.get("name") or id_claims.get("name")
        user = find_or_create_user(
            db,
            issuer=settings.OIDC_ISSUER.rstrip("/"),
            subject=str(id_claims["sub"]),
            email=str(email) if email else None,
            display_name=str(display_name) if display_name else None,
        )
        local_token = create_local_session(
            db,
            user,
            str(id_claims["sid"]),
            str(id_claims["active_organization_id"]),
            str(id_claims["active_bundle_id"]),
            tx.client_id,
            auth_mode=str(id_claims["auth_mode"]),
            active_role=id_claims["active_role"],
        )

        redirect = _frontend_redirect(return_to, login="success")
        _set_session_cookie(
            redirect,
            local_token,
            client_id=tx.client_id,
            organization_id=str(id_claims["active_organization_id"]),
            bundle_id=str(id_claims["active_bundle_id"]),
        )
        _clear_oidc_transaction_cookies(redirect, state)
        return redirect
    except HTTPException as exc:
        logger.warning("OIDC callback rejected: %s", exc.detail)
        redirect = _frontend_redirect(return_to, auth_error=str(exc.detail)[:300])
        _clear_oidc_transaction_cookies(redirect, state)
        return redirect
    except Exception:
        logger.exception("OIDC callback failed")
        redirect = _frontend_redirect(
            return_to,
            auth_error="OIDC callback failed. Check FastAPI logs.",
        )
        _clear_oidc_transaction_cookies(redirect, state)
        return redirect


@app.get("/auth/me")
def who_am_i(request: Request, db: Session = Depends(get_db)):
    try:
        user, local_session = _get_current_user(request, db)
    except HTTPException as exc:
        # The frontend helper watches for a 401 and restarts OIDC with its
        # current organization/bundle/client context. Keep the legacy 200 false
        # response only when the request carries no launch context.
        if any(request.headers.get(name) for name in (
            "x-organization-id", "x-bundle-id", "x-oidc-client-id"
        )):
            raise exc
        return JSONResponse({"authenticated": False}, status_code=200)
    return {
        "authenticated": True,
        "user": {"id": user.id, "email": user.email, "name": user.display_name},
        "session": {
            "id": local_session.id,
            "expires_at": local_session.expires_at,
            "active_organization_id": local_session.active_organization_id,
            "active_bundle_id": local_session.active_bundle_id,
            "oidc_client_id": local_session.oidc_client_id,
            "auth_mode": local_session.auth_mode,
            # Role belongs to this selected workspace session, not globally to TestUser.
            "role": local_session.active_role_name,
            "active_role": _active_role_payload(local_session),
        },
    }


@app.post("/auth/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    cookie_name = _session_cookie_name(
        request.headers.get("x-oidc-client-id"),
        request.headers.get("x-organization-id"),
        request.headers.get("x-bundle-id"),
    )
    raw_token = request.cookies.get(cookie_name)
    if raw_token:
        local_session = db.scalar(select(LocalSession).where(LocalSession.token_hash == _sha256(raw_token)))
        if local_session and local_session.revoked_at is None:
            local_session.revoked_at = _now()
            db.commit()
    response.delete_cookie(
        key=cookie_name,
        path="/",
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="lax",
    )
    return {"detail": "Signed out of the test application. The central Lulu SSO session is unchanged."}


@app.get("/api/protected")
def protected_resource(request: Request, db: Session = Depends(get_db)):
    user, local_session = _get_current_user(request, db)
    return {
        "message": "You reached a protected API using the local test-app session.",
        "user_id": user.id,
        "active_organization_id": local_session.active_organization_id,
        "active_bundle_id": local_session.active_bundle_id,
        "oidc_client_id": local_session.oidc_client_id,
        "auth_mode": local_session.auth_mode,
        "role": local_session.active_role_name,
        "active_role": _active_role_payload(local_session),
    }


@app.post("/auth/backchannel-logout")
async def backchannel_logout(request: Request, db: Session = Depends(get_db)):
    """Receive central IdP form-encoded logout_token and revoke matching local sessions."""
    body = (await request.body()).decode("utf-8", errors="strict")
    form = parse_qs(body, keep_blank_values=True)
    values = form.get("logout_token", [])
    if len(values) != 1 or not values[0]:
        raise HTTPException(status_code=400, detail="Expected exactly one logout_token form field.")

    claims = await validate_backchannel_logout(values[0])
    apply_backchannel_logout(db, claims)
    return {"detail": "Backchannel logout event processed."}
