export function up(pgm) {
  pgm.sql(`
    -- Activity log (Arch appendix: admin panel "Activity" view). Server errors
    -- (global exception filter, background job failures) and notable info
    -- events (export runs). Append-only like audit_log; 30-day retention is
    -- handled by ActivityLogService.
    CREATE TABLE activity_log (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('error','info')),
      code text NOT NULL,
      message text NOT NULL,
      stack text,
      status_code integer,
      path text,
      method text,
      user_id uuid REFERENCES users(id),
      request_id uuid,
      ip inet,
      context jsonb NOT NULL DEFAULT '{}'::jsonb,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_activity_log_at ON activity_log (at DESC);
    CREATE INDEX ix_activity_log_kind_at ON activity_log (kind, at DESC);
    REVOKE UPDATE, DELETE ON activity_log FROM PUBLIC;
  `);
}

export function down() {
  // Forward-only schema transition per DDS.md.
}
