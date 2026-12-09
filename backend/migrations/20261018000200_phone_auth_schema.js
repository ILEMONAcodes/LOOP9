// S2 (plan.md §4) — schema support for phone-first authentication.
// Pre-step in production: pg_dump snapshot (plan.md §4, S2 safety note).
// `down()` is documented dev-only per DDS forward-only policy; production rollback = restore snapshot.
const CONSTRAINTS = `
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key;
    ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email_not_null ON users (email) WHERE email IS NOT NULL;

    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
    ALTER TABLE users ADD CONSTRAINT users_status_check
      CHECK (status IN ('invited', 'active', 'deactivated', 'pending_verification', 'pending_approval'));

    ALTER TABLE users ADD COLUMN IF NOT EXISTS accepted_terms_at timestamptz;

    CREATE UNIQUE INDEX IF NOT EXISTS ux_users_phone ON users (phone) WHERE phone IS NOT NULL;

    CREATE TABLE IF NOT EXISTS phone_verifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      phone text NOT NULL,
      code_hash text NOT NULL,
      expires_at timestamptz NOT NULL,
      attempts integer NOT NULL DEFAULT 0,
      consumed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ix_phone_verifications_phone
      ON phone_verifications (phone, created_at DESC);
    CREATE INDEX IF NOT EXISTS ix_phone_verifications_user
      ON phone_verifications (user_id, created_at DESC);
`;

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(CONSTRAINTS);
}

export async function down(pgm) {
  // Dev-only (DDS.md forward-only policy). Production rollback = restore pg_dump snapshot.
  pgm.sql(`
    DROP TABLE IF EXISTS phone_verifications;
    DROP INDEX IF EXISTS ux_users_phone;
    ALTER TABLE users DROP COLUMN IF EXISTS accepted_terms_at;
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
    ALTER TABLE users ADD CONSTRAINT users_status_check
      CHECK (status IN ('invited', 'active', 'deactivated'));
    DROP INDEX IF EXISTS ux_users_email_not_null;
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
    CREATE UNIQUE INDEX users_email_key ON users (email);
  `);
}
