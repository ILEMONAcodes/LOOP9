// Persist Lulu OIDC auth_mode and active_role claims on handoffs and OIDC refresh sessions.
export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE oidc_handoffs
      ADD COLUMN IF NOT EXISTS auth_mode text,
      ADD COLUMN IF NOT EXISTS active_role_id integer,
      ADD COLUMN IF NOT EXISTS active_role_name text,
      ADD COLUMN IF NOT EXISTS active_role_bundle_access_ids jsonb,
      ADD COLUMN IF NOT EXISTS active_bundle_id text;

    ALTER TABLE refresh_tokens
      ADD COLUMN IF NOT EXISTS auth_mode text,
      ADD COLUMN IF NOT EXISTS active_role_id integer,
      ADD COLUMN IF NOT EXISTS active_role_name text,
      ADD COLUMN IF NOT EXISTS active_role_bundle_access_ids jsonb,
      ADD COLUMN IF NOT EXISTS active_bundle_id text;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE refresh_tokens
      DROP COLUMN IF EXISTS active_bundle_id,
      DROP COLUMN IF EXISTS active_role_bundle_access_ids,
      DROP COLUMN IF EXISTS active_role_name,
      DROP COLUMN IF EXISTS active_role_id,
      DROP COLUMN IF EXISTS auth_mode;

    ALTER TABLE oidc_handoffs
      DROP COLUMN IF EXISTS active_bundle_id,
      DROP COLUMN IF EXISTS active_role_bundle_access_ids,
      DROP COLUMN IF EXISTS active_role_name,
      DROP COLUMN IF EXISTS active_role_id,
      DROP COLUMN IF EXISTS auth_mode;
  `);
}
