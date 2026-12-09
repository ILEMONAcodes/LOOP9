export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      purpose text NOT NULL DEFAULT 'password_reset' CHECK (purpose IN ('password_reset', 'invitation')),
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ix_password_resets_user ON password_resets (user_id);
    CREATE INDEX IF NOT EXISTS ix_password_resets_token_hash ON password_resets (token_hash);
  `);
}

export async function down(pgm) {
  pgm.sql(`DROP TABLE IF EXISTS password_resets CASCADE;`);
}
