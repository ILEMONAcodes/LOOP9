export function up(pgm) {
  pgm.sql(`
    CREATE TABLE job_titles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    );

    CREATE UNIQUE INDEX ix_job_titles_name ON job_titles (lower(name)) WHERE deleted_at IS NULL;

    CREATE TRIGGER trg_job_titles_updated_at BEFORE UPDATE ON job_titles
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    ALTER TABLE users ADD COLUMN job_title_id uuid REFERENCES job_titles (id);
    CREATE INDEX ix_users_job_title_id ON users (job_title_id) WHERE deleted_at IS NULL;
  `);
}

export function down() {
  // Forward-only migration pattern per repository convention
}
