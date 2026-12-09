// Lulu OIDC relying-party state. This deployment is single-tenant: the
// organizations table was removed, so organization_external_ids records the
// one Lulu organization this API is bound to.
export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE organization_external_ids (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      issuer text NOT NULL,
      external_id text NOT NULL,
      display_name text,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (issuer, external_id)
    );
    CREATE UNIQUE INDEX ux_organization_external_ids_singleton
      ON organization_external_ids ((true));

    CREATE TABLE external_identities (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      issuer text NOT NULL,
      subject text NOT NULL,
      email text,
      display_name text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (issuer, subject)
    );
    CREATE INDEX ix_external_identities_user ON external_identities (user_id);

    CREATE TABLE oidc_transactions (
      state_hash text PRIMARY KEY,
      nonce text NOT NULL,
      code_verifier text NOT NULL,
      client_id text NOT NULL,
      redirect_uri text NOT NULL,
      organization_id text NOT NULL,
      bundle_id text NOT NULL,
      return_to text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz
    );
    CREATE INDEX ix_oidc_transactions_expires ON oidc_transactions (expires_at);

    CREATE TABLE oidc_handoffs (
      code_hash text PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      central_sid text NOT NULL,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE oidc_backchannel_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      issuer text NOT NULL,
      client_id text NOT NULL,
      jti text NOT NULL,
      received_at timestamptz NOT NULL DEFAULT now(),
      payload jsonb,
      UNIQUE (issuer, jti)
    );

    ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS central_sid text;
    CREATE INDEX ix_refresh_tokens_central_sid
      ON refresh_tokens (central_sid)
      WHERE central_sid IS NOT NULL AND revoked_at IS NULL;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS ix_refresh_tokens_central_sid;
    ALTER TABLE refresh_tokens DROP COLUMN IF EXISTS central_sid;
    DROP TABLE IF EXISTS oidc_backchannel_events;
    DROP TABLE IF EXISTS oidc_handoffs;
    DROP TABLE IF EXISTS oidc_transactions;
    DROP TABLE IF EXISTS external_identities;
    DROP TABLE IF EXISTS organization_external_ids;
  `);
}
