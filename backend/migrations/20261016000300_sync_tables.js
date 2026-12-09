export function up(pgm) {
  pgm.sql(`
    -- DDS §6: idempotency record of *client operations*, not domain events.
    CREATE TABLE sync_ledger (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      device_id text NOT NULL,
      op_id uuid NOT NULL UNIQUE,
      batch_id uuid NOT NULL,
      device_seq bigint NOT NULL,
      op_type text NOT NULL,
      entity_key text,
      payload jsonb,
      client_ts timestamptz NOT NULL,
      batch_sent_at timestamptz NOT NULL,
      server_received_at timestamptz NOT NULL,
      effective_ts timestamptz NOT NULL,
      clock_offset_ms integer NOT NULL,
      status text NOT NULL DEFAULT 'applied'
        CHECK (status IN ('applied', 'rejected', 'conflict')),
      error_code text,
      result jsonb,
      processed_at timestamptz,
      protocol_version smallint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (status <> 'applied' OR error_code IS NULL)
    );

    CREATE INDEX ix_sync_ledger_user_seq ON sync_ledger (user_id, device_seq);
    CREATE INDEX ix_sync_ledger_status ON sync_ledger (status);
    -- sync-scrub (DDS §16): payloads older than 30 days are scrubbed; the
    -- partial index targets unscrubbed rows only, so scrub passes stay cheap.
    CREATE INDEX ix_sync_ledger_scrub
      ON sync_ledger (created_at) WHERE payload IS NOT NULL;

    CREATE TABLE sync_conflicts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      sync_ledger_id uuid NOT NULL REFERENCES sync_ledger(id),
      user_id uuid NOT NULL REFERENCES users(id),
      entity_type text NOT NULL,
      entity_id uuid,
      conflict_type text NOT NULL,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      status text NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'resolved', 'dismissed')),
      resolved_by uuid REFERENCES users(id),
      resolved_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK (resolved_at IS NULL OR resolved_by IS NOT NULL)
    );

    CREATE INDEX ix_sync_conflicts_status ON sync_conflicts (status, created_at DESC);
    CREATE INDEX ix_sync_conflicts_user ON sync_conflicts (user_id, created_at DESC);

    CREATE TRIGGER trg_sync_ledger_updated_at BEFORE UPDATE ON sync_ledger
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
}

export function down() {
  // Forward-only migration; apply a reviewed follow-up migration to change schema.
}
