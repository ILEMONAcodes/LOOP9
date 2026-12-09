"""SQLAlchemy models for the OIDC relying-party test app.

No tables are created automatically. Generate/apply migrations in your own database workflow.
"""

import uuid

from sqlalchemy import ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


def _uuid() -> str:
    return str(uuid.uuid4())


class TestUser(Base):
    __tablename__ = "oidc_test_users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str | None] = mapped_column(String(320), nullable=True, index=True)
    display_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[int] = mapped_column(Integer, nullable=False)
    updated_at: Mapped[int] = mapped_column(Integer, nullable=False)

    identities: Mapped[list["ExternalIdentity"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    sessions: Mapped[list["LocalSession"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class ExternalIdentity(Base):
    __tablename__ = "oidc_test_external_identities"
    __table_args__ = (UniqueConstraint("issuer", "subject", name="uq_oidc_test_issuer_subject"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("oidc_test_users.id", ondelete="CASCADE"), index=True)
    issuer: Mapped[str] = mapped_column(String(512), nullable=False)
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    display_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[int] = mapped_column(Integer, nullable=False)
    updated_at: Mapped[int] = mapped_column(Integer, nullable=False)

    user: Mapped[TestUser] = relationship(back_populates="identities")


class OIDCTransaction(Base):
    """Short-lived authorization transaction containing state, nonce and PKCE verifier."""

    __tablename__ = "oidc_test_transactions"

    state_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    nonce: Mapped[str] = mapped_column(String(255), nullable=False)
    code_verifier: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at: Mapped[int] = mapped_column(Integer, nullable=False)
    expires_at: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    consumed_at: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Bind the callback to the client selected at launch; never trust a callback URL param.
    client_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    redirect_uri: Mapped[str | None] = mapped_column(String(1024), nullable=True)


class LocalSession(Base):
    __tablename__ = "oidc_test_sessions"
    __table_args__ = (Index("ix_oidc_test_sessions_central_sid", "central_sid"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("oidc_test_users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    central_sid: Mapped[str] = mapped_column(String(255), nullable=False)
    # Organization, bundle, client and role context are bound to this local RP session.
    # A user's role is workspace-specific, so it belongs on LocalSession rather than TestUser.
    active_organization_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    active_bundle_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    oidc_client_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    auth_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    active_role_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    active_role_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # Store the granted role bundle IDs as JSON text for portable SQLite/PostgreSQL migrations.
    active_role_bundle_access_ids_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[int] = mapped_column(Integer, nullable=False)
    expires_at: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    revoked_at: Mapped[int | None] = mapped_column(Integer, nullable=True)

    user: Mapped[TestUser] = relationship(back_populates="sessions")


class BackchannelLogoutEvent(Base):
    __tablename__ = "oidc_test_backchannel_logout_events"
    __table_args__ = (UniqueConstraint("issuer", "jti", name="uq_oidc_test_logout_issuer_jti"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    issuer: Mapped[str] = mapped_column(String(512), nullable=False)
    client_id: Mapped[str] = mapped_column(String(255), nullable=False)
    jti: Mapped[str] = mapped_column(String(255), nullable=False)
    received_at: Mapped[int] = mapped_column(Integer, nullable=False)
    payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
