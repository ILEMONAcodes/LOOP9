from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import secrets
import time
from typing import Any
from urllib.parse import urlencode
from jwt.exceptions import InvalidTokenError

import httpx
import jwt
from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from config import settings
from models import (
    BackchannelLogoutEvent,
    ExternalIdentity,
    LocalSession,
    OIDCTransaction,
    TestUser,
)

logger = logging.getLogger(__name__)
BACKCHANNEL_EVENT = "http://schemas.openid.net/event/backchannel-logout"


def _now() -> int:
    return int(time.time())


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _issuer() -> str:
    issuer = str(settings.OIDC_ISSUER or "").strip().rstrip("/")
    if not issuer:
        raise RuntimeError("Set OIDC_ISSUER in backend/.env.")
    return issuer


def _configured_oidc_clients() -> dict[str, dict[str, str]]:
    """Read relying-party secrets only from backend environment configuration."""
    clients: dict[str, dict[str, str]] = {}
    raw = str(getattr(settings, "OIDC_CLIENTS_JSON", "") or "").strip()
    if raw:
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise RuntimeError("OIDC_CLIENTS_JSON must contain valid JSON.") from exc
        if not isinstance(parsed, dict):
            raise RuntimeError("OIDC_CLIENTS_JSON must be a JSON object keyed by client ID.")
        for client_id, config in parsed.items():
            if not isinstance(client_id, str) or not isinstance(config, dict):
                continue
            secret = str(config.get("client_secret") or "")
            redirect_uri = str(config.get("redirect_uri") or "")
            if client_id and secret and redirect_uri:
                clients[client_id] = {"client_secret": secret, "redirect_uri": redirect_uri}

    # Backward-compatible single-client configuration.
    default_id = str(settings.OIDC_CLIENT_ID or "").strip()
    default_secret = str(settings.OIDC_CLIENT_SECRET or "")
    default_redirect = str(settings.OIDC_REDIRECT_URI or "").strip()
    if default_id and default_secret and default_redirect:
        clients.setdefault(default_id, {
            "client_secret": default_secret,
            "redirect_uri": default_redirect,
        })
    return clients


def _resolve_client_config(client_id: str) -> dict[str, str]:
    if not client_id or len(client_id) > 255:
        raise HTTPException(status_code=400, detail="A valid OIDC client_id is required.")
    config = _configured_oidc_clients().get(client_id)
    if config is None:
        raise HTTPException(status_code=400, detail="This OIDC client_id is not configured on this relying party.")
    return config


def _configured_client_ids() -> list[str]:
    client_ids = sorted(_configured_oidc_clients())
    if not client_ids:
        raise RuntimeError("Configure OIDC_CLIENT_ID/OIDC_CLIENT_SECRET or OIDC_CLIENTS_JSON in backend/.env.")
    return client_ids


async def fetch_discovery(client: httpx.AsyncClient) -> dict[str, Any]:
    issuer = _issuer()
    response = await client.get(f"{issuer}/.well-known/openid-configuration")
    response.raise_for_status()
    metadata = response.json()
    if metadata.get("issuer", "").rstrip("/") != issuer:
        raise RuntimeError("OIDC discovery issuer does not match configured OIDC_ISSUER.")
    for field in ("authorization_endpoint", "token_endpoint", "userinfo_endpoint", "jwks_uri"):
        if not metadata.get(field):
            raise RuntimeError(f"OIDC discovery metadata is missing {field}.")
    return metadata


async def build_authorization_url(
    db: Session,
    *,
    organization_id: str,
    bundle_id: str,
    client_id: str,
) -> tuple[str, str]:
    """Create a PKCE request bound to the organization and launched bundle."""
    client_config = _resolve_client_config(client_id)
    if not organization_id or len(organization_id) > 64:
        raise HTTPException(status_code=400, detail="A valid organization_id is required to launch this bundle.")
    if not bundle_id or not bundle_id.isdigit() or int(bundle_id) <= 0:
        raise HTTPException(status_code=400, detail="A positive bundle_id is required to launch this bundle.")
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    code_verifier = secrets.token_urlsafe(64)  # 86 chars, within RFC 7636 bounds.
    code_challenge = _b64url(hashlib.sha256(code_verifier.encode("ascii")).digest())
    now = _now()

    db.add(
        OIDCTransaction(
            state_hash=_sha256(state),
            nonce=nonce,
            code_verifier=code_verifier,
            client_id=client_id,
            redirect_uri=client_config["redirect_uri"],
            created_at=now,
            expires_at=now + settings.OIDC_TRANSACTION_TTL_SECONDS,
        )
    )
    db.commit()

    async with httpx.AsyncClient(timeout=settings.HTTP_TIMEOUT_SECONDS) as client:
        metadata = await fetch_discovery(client)

    query = {
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": client_config["redirect_uri"],
        "scope": "openid profile email organizations",
        "organization_id": organization_id,
        "bundle_id": bundle_id,
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        # Do not set prompt=login here. Marketplace launch happens after the
        # user has authenticated with the mother application, so the IdP should
        # reuse its existing central SSO session. If there is no valid central
        # session, the IdP will redirect the browser to its normal sign-in page.
    }
    return f"{metadata['authorization_endpoint']}?{urlencode(query)}", state


def consume_transaction(db: Session, state: str, state_cookie: str | None) -> OIDCTransaction:
    if not state_cookie or not hmac.compare_digest(state, state_cookie):
        raise HTTPException(status_code=400, detail="OIDC state cookie does not match callback state.")

    state_hash = _sha256(state)
    now = _now()

    # Conditional UPDATE makes the transaction one-use even if two callback
    # requests arrive concurrently.
    result = db.execute(
        update(OIDCTransaction)
        .where(
            OIDCTransaction.state_hash == state_hash,
            OIDCTransaction.consumed_at.is_(None),
            OIDCTransaction.expires_at >= now,
        )
        .values(consumed_at=now)
    )
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=400, detail="OIDC login transaction is missing, expired or already used.")

    db.commit()
    tx = db.get(OIDCTransaction, state_hash)
    if tx is None:
        raise HTTPException(status_code=400, detail="OIDC login transaction could not be loaded.")
    return tx


async def exchange_code(
    code: str,
    code_verifier: str,
    *,
    client_id: str,
    redirect_uri: str,
) -> dict[str, Any]:
    client_config = _resolve_client_config(client_id)
    if redirect_uri != client_config["redirect_uri"]:
        raise HTTPException(status_code=400, detail="OIDC transaction redirect URI does not match the server-side client configuration.")
    async with httpx.AsyncClient(timeout=settings.HTTP_TIMEOUT_SECONDS) as client:
        metadata = await fetch_discovery(client)
        response = await client.post(
            metadata["token_endpoint"],
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect_uri,
                "code_verifier": code_verifier,
            },
            auth=(client_id, client_config["client_secret"]),
            headers={"Accept": "application/json"},
        )
        if response.status_code >= 400:
            logger.error("OIDC token endpoint returned %s: %s", response.status_code, response.text[:1000])
            raise HTTPException(status_code=502, detail="Central token exchange failed. Check backend logs.")
        tokens = response.json()

    if not tokens.get("id_token") or not tokens.get("access_token"):
        raise HTTPException(status_code=502, detail="Central token response did not contain the expected tokens.")
    return tokens


async def _verified_claims(
    token: str,
    *,
    required: list[str],
    audience: str | list[str],
) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=settings.HTTP_TIMEOUT_SECONDS) as client:
        metadata = await fetch_discovery(client)
        jwks_response = await client.get(metadata["jwks_uri"])
        jwks_response.raise_for_status()
        jwks = jwks_response.json().get("keys", [])

    try:
        header = jwt.get_unverified_header(token)
        if header.get("alg") != "RS256" or not header.get("kid"):
            raise InvalidTokenError("Unexpected signing algorithm or missing key id.")
        jwk = next((item for item in jwks if item.get("kid") == header["kid"]), None)
        if not jwk:
            raise InvalidTokenError("Signing key was not found in the central JWKS.")
        signing_key = jwt.PyJWK.from_dict(jwk).key
        return jwt.decode(
            token,
            signing_key,
            algorithms=["RS256"],
            audience=audience,
            issuer=_issuer(),
            leeway=60,
            options={"require": required},
        )
    except (jwt.PyJWTError, StopIteration, KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=401, detail=f"OIDC token validation failed: {exc}") from exc


def _positive_id_list(value: Any, claim_name: str) -> list[int]:
    """Validate a claim containing positive integer database IDs."""
    if not isinstance(value, list):
        raise HTTPException(status_code=401, detail=f"ID token {claim_name} claim must be a list.")
    normalized: list[int] = []
    for item in value:
        if isinstance(item, bool):
            raise HTTPException(status_code=401, detail=f"ID token {claim_name} contains an invalid ID.")
        try:
            item_id = int(item)
        except (TypeError, ValueError):
            raise HTTPException(status_code=401, detail=f"ID token {claim_name} contains an invalid ID.")
        if item_id <= 0 or str(item).strip() not in {str(item_id), f"+{item_id}"}:
            raise HTTPException(status_code=401, detail=f"ID token {claim_name} contains an invalid ID.")
        normalized.append(item_id)
    if len(normalized) != len(set(normalized)):
        raise HTTPException(status_code=401, detail=f"ID token {claim_name} contains duplicate IDs.")
    return sorted(normalized)


async def validate_id_token(
    id_token: str,
    expected_nonce: str,
    *,
    expected_client_id: str,
) -> dict[str, Any]:
    _resolve_client_config(expected_client_id)
    claims = await _verified_claims(
        id_token,
        required=["iss", "sub", "aud", "exp", "iat", "nonce", "sid"],
        audience=expected_client_id,
    )
    actual_nonce = str(claims.get("nonce", ""))
    if not hmac.compare_digest(actual_nonce, expected_nonce):
        raise HTTPException(status_code=401, detail="ID token nonce does not match the login transaction.")
    if not claims.get("sub") or not claims.get("sid"):
        raise HTTPException(status_code=401, detail="ID token is missing sub or sid.")

    auth_mode = str(claims.get("auth_mode") or "").strip().lower()
    if auth_mode not in {"iam", "root"}:
        raise HTTPException(status_code=401, detail="ID token is missing a valid auth_mode claim.")

    active_role = claims.get("active_role")
    if not isinstance(active_role, dict):
        raise HTTPException(status_code=401, detail="ID token is missing the active_role claim.")
    role_name = str(active_role.get("name") or "").strip()
    role_id_raw = active_role.get("id")
    if not role_name or isinstance(role_id_raw, bool):
        raise HTTPException(status_code=401, detail="ID token contains an invalid active_role claim.")
    try:
        role_id = int(role_id_raw)
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="ID token contains an invalid active role ID.")
    if role_id <= 0 or str(role_id_raw).strip() not in {str(role_id), f"+{role_id}"}:
        raise HTTPException(status_code=401, detail="ID token contains an invalid active role ID.")

    top_level_role = str(claims.get("role") or "").strip()
    if top_level_role.casefold() != role_name.casefold():
        raise HTTPException(status_code=401, detail="ID token role and active_role claims do not match.")
    if auth_mode == "root" and role_name.casefold() != "owner":
        raise HTTPException(status_code=401, detail="Root authentication must resolve to an owner role.")
    if auth_mode == "iam" and role_name.casefold() == "owner":
        raise HTTPException(status_code=401, detail="IAM authentication cannot resolve to the owner role.")

    # Support either naming field, but if the IdP provides both they must agree.
    ids_from_access = active_role.get("bundle_access_ids")
    ids_from_access_legacy = active_role.get("bundle_access")
    if ids_from_access is None and ids_from_access_legacy is None:
        raise HTTPException(status_code=401, detail="ID token active_role is missing bundle access IDs.")
    role_bundle_ids = _positive_id_list(
        ids_from_access if ids_from_access is not None else ids_from_access_legacy,
        "active_role.bundle_access_ids",
    )
    if ids_from_access is not None and ids_from_access_legacy is not None:
        legacy_ids = _positive_id_list(ids_from_access_legacy, "active_role.bundle_access")
        if legacy_ids != role_bundle_ids:
            raise HTTPException(status_code=401, detail="ID token active_role bundle access claims do not match.")

    active_organization_id = claims.get("active_organization_id")
    active_bundle_id = claims.get("active_bundle_id")
    organizations = claims.get("organizations")
    if not isinstance(active_organization_id, str) or not active_organization_id:
        raise HTTPException(status_code=401, detail="ID token is missing the selected organization.")
    if active_bundle_id is None or not str(active_bundle_id).isdigit() or int(active_bundle_id) <= 0:
        raise HTTPException(status_code=401, detail="ID token is missing the selected bundle.")
    if not isinstance(organizations, list):
        raise HTTPException(status_code=401, detail="ID token does not contain organization memberships.")

    active_org = next(
        (item for item in organizations
         if isinstance(item, dict) and str(item.get("organization_id")) == active_organization_id),
        None,
    )
    if active_org is None:
        raise HTTPException(status_code=401, detail="Selected organization is not present in the organization claims.")

    organization_role = active_org.get("role")
    if not isinstance(organization_role, dict):
        raise HTTPException(status_code=401, detail="Selected organization is missing its role claim.")
    organization_role_name = str(organization_role.get("name") or "").strip()
    if organization_role_name.casefold() != role_name.casefold():
        raise HTTPException(status_code=401, detail="Active role does not match the selected organization's role.")
    organization_role_ids = organization_role.get("bundle_access")
    if organization_role_ids is not None:
        if _positive_id_list(organization_role_ids, "organizations.role.bundle_access") != role_bundle_ids:
            raise HTTPException(status_code=401, detail="Active role bundle grants do not match the organization role claim.")

    active_bundles = active_org.get("bundles")
    if not isinstance(active_bundles, list):
        raise HTTPException(status_code=401, detail="Selected organization has no valid bundle claim.")
    active_bundle = next(
        (item for item in active_bundles
         if isinstance(item, dict) and str(item.get("id")) == str(active_bundle_id)),
        None,
    )
    if active_bundle is None:
        raise HTTPException(status_code=401, detail="Selected bundle is not assigned to the selected organization.")
    if int(active_bundle_id) not in role_bundle_ids:
        raise HTTPException(status_code=401, detail="Selected bundle is not granted by the active role.")
    if str(active_bundle.get("oidc_client_id") or "") != expected_client_id:
        raise HTTPException(status_code=401, detail="Selected bundle's OIDC client ID does not match this relying party.")
    return claims


async def fetch_userinfo(access_token: str, expected_subject: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=settings.HTTP_TIMEOUT_SECONDS) as client:
        metadata = await fetch_discovery(client)
        response = await client.get(
            metadata["userinfo_endpoint"],
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if response.status_code >= 400:
            raise HTTPException(status_code=502, detail="Central UserInfo request failed.")
        profile = response.json()

    if str(profile.get("sub", "")) != expected_subject:
        raise HTTPException(status_code=401, detail="UserInfo subject does not match ID token subject.")
    return profile


def find_or_create_user(
    db: Session,
    *,
    issuer: str,
    subject: str,
    email: str | None,
    display_name: str | None,
) -> TestUser:
    now = _now()
    identity = db.scalar(
        select(ExternalIdentity).where(
            ExternalIdentity.issuer == issuer,
            ExternalIdentity.subject == subject,
        )
    )
    if identity:
        user = db.get(TestUser, identity.user_id)
        if user is None:
            raise RuntimeError("External identity points to a missing local test user.")
        identity.email = email
        identity.display_name = display_name
        identity.updated_at = now
        user.email = email
        user.display_name = display_name
        user.updated_at = now
        db.commit()
        return user

    user = TestUser(email=email, display_name=display_name, created_at=now, updated_at=now)
    db.add(user)
    db.flush()
    db.add(
        ExternalIdentity(
            user_id=user.id,
            issuer=issuer,
            subject=subject,
            email=email,
            display_name=display_name,
            created_at=now,
            updated_at=now,
        )
    )
    db.commit()
    db.refresh(user)
    return user


def create_local_session(
    db: Session,
    user: TestUser,
    central_sid: str,
    active_organization_id: str,
    active_bundle_id: str,
    oidc_client_id: str,
    *,
    auth_mode: str,
    active_role: dict[str, Any],
) -> str:
    """Persist the selected workspace role with the RP's context-bound session."""
    mode = str(auth_mode or "").strip().lower()
    if mode not in {"iam", "root"}:
        raise ValueError("A valid auth_mode is required to create a local session.")
    if not isinstance(active_role, dict):
        raise ValueError("A validated active_role claim is required to create a local session.")

    role_name = str(active_role.get("name") or "").strip()
    role_id = int(active_role.get("id") or 0)
    role_bundle_ids = active_role.get("bundle_access_ids")
    if role_bundle_ids is None:
        role_bundle_ids = active_role.get("bundle_access")
    normalized_role_bundle_ids = _positive_id_list(role_bundle_ids, "active_role.bundle_access_ids")
    if not role_name or role_id <= 0:
        raise ValueError("The active_role claim is incomplete.")

    raw_token = secrets.token_urlsafe(48)
    now = _now()
    db.add(
        LocalSession(
            user_id=user.id,
            token_hash=_sha256(raw_token),
            central_sid=central_sid,
            active_organization_id=active_organization_id,
            active_bundle_id=active_bundle_id,
            oidc_client_id=oidc_client_id,
            auth_mode=mode,
            active_role_id=role_id,
            active_role_name=role_name,
            active_role_bundle_access_ids_json=json.dumps(normalized_role_bundle_ids),
            created_at=now,
            expires_at=now + settings.SESSION_TTL_SECONDS,
        )
    )
    db.commit()
    return raw_token


async def validate_backchannel_logout(logout_token: str) -> dict[str, Any]:
    claims = await _verified_claims(
        logout_token,
        required=["iss", "aud", "exp", "iat", "jti", "events"],
        audience=_configured_client_ids(),
    )
    events = claims.get("events")
    if not isinstance(events, dict) or BACKCHANNEL_EVENT not in events:
        raise HTTPException(status_code=400, detail="Logout token is missing the backchannel logout event.")
    if "nonce" in claims:
        raise HTTPException(status_code=400, detail="Backchannel logout token must not contain nonce.")
    if not claims.get("sid") and not claims.get("sub"):
        raise HTTPException(status_code=400, detail="Logout token must contain sid or sub.")
    return claims


def apply_backchannel_logout(db: Session, claims: dict[str, Any]) -> bool:
    """Record the logout jti once and revoke sessions matching sid (or subject fallback)."""
    issuer = str(claims["iss"])
    jti = str(claims["jti"])
    audience = claims.get("aud")
    event_client_id = audience[0] if isinstance(audience, list) and audience else str(audience or "unknown")
    event = BackchannelLogoutEvent(
        issuer=issuer,
        client_id=event_client_id,
        jti=jti,
        received_at=_now(),
        payload_json=json.dumps({"sid": claims.get("sid"), "sub": claims.get("sub")}),
    )
    db.add(event)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        return False  # Already processed; idempotent success at the HTTP layer.

    query = update(LocalSession).where(LocalSession.revoked_at.is_(None))
    if claims.get("sid"):
        query = query.where(LocalSession.central_sid == str(claims["sid"]))
    else:
        identity = db.scalar(
            select(ExternalIdentity).where(
                ExternalIdentity.issuer == issuer,
                ExternalIdentity.subject == str(claims["sub"]),
            )
        )
        if identity is None:
            db.commit()
            return True
        query = query.where(LocalSession.user_id == identity.user_id)

    db.execute(query.values(revoked_at=_now()))
    db.commit()
    return True
