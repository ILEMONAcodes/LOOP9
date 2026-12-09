export function up(pgm) {
  pgm.sql(`
    ALTER TABLE outbox_events ADD COLUMN processed_at timestamptz;
    UPDATE outbox_events SET processed_at = published_at WHERE published_at IS NOT NULL;
    CREATE INDEX ix_outbox_events_unprocessed
      ON outbox_events (created_at, id) WHERE processed_at IS NULL;
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS ix_outbox_events_unprocessed;
    ALTER TABLE outbox_events DROP COLUMN IF EXISTS processed_at;
  `);
}
