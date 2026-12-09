export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS citext;
    CREATE TABLE organizations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      timezone text NOT NULL DEFAULT 'Europe/Berlin',
      holiday_region text,
      settings jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (id)
    );
    CREATE TABLE users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      email citext NOT NULL UNIQUE,
      password_hash text NOT NULL,
      role text NOT NULL CHECK (role IN ('owner', 'manager', 'technician')),
      first_name text NOT NULL,
      last_name text NOT NULL,
      personnel_number text,
      status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'deactivated')),
      daily_target_minutes integer NOT NULL DEFAULT 480,
      weekly_target_minutes integer,
      locale text NOT NULL DEFAULT 'de',
      last_login_at timestamptz,
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      UNIQUE (organization_id, id),
      UNIQUE (organization_id, personnel_number)
    );
    CREATE INDEX ix_users_org_role_status ON users (organization_id, role, status);
    CREATE TABLE refresh_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      user_id uuid NOT NULL,
      token_hash text NOT NULL UNIQUE,
      family_id uuid NOT NULL,
      device_id text,
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      replaced_by uuid REFERENCES refresh_tokens(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id)
    );
    CREATE INDEX ix_refresh_tokens_user ON refresh_tokens (organization_id, user_id);
    CREATE INDEX ix_refresh_tokens_family ON refresh_tokens (family_id);
    CREATE TABLE audit_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      actor_id uuid,
      actor_role text,
      action text NOT NULL,
      entity_type text NOT NULL,
      entity_id uuid,
      before jsonb,
      after jsonb,
      reason text,
      request_id uuid,
      ip inet,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_audit_log_org_at ON audit_log (organization_id, at DESC);
    CREATE INDEX ix_audit_log_org_entity ON audit_log (organization_id, entity_type, entity_id);
    REVOKE UPDATE, DELETE ON audit_log FROM PUBLIC;
  `);
}

export async function down(pgm) {
  // Schema changes are forward-only per DDS.md; use an explicit follow-up migration.
}
