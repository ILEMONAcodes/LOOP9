/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  pgm.sql(`
    -- 1. Employee mobile access and location verification policy columns
    ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile_enabled boolean NOT NULL DEFAULT true;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS location_verification_required boolean NOT NULL DEFAULT true;

    -- 2. Index for efficient scheduled reminder checks
    CREATE INDEX IF NOT EXISTS ix_projects_reminder_date ON projects (reminder_date)
    WHERE reminder_date IS NOT NULL AND status = 'active' AND deleted_at IS NULL;
  `);
}

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function down(pgm) {
  // Forward-only migration pattern per repository convention
}
