export function up(pgm) {
  pgm.sql(`
    CREATE TABLE notifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type text NOT NULL,
      title text NOT NULL,
      body text NOT NULL,
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      dedupe_key text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      read_at timestamptz,
      CONSTRAINT uq_notifications_user_dedupe UNIQUE (user_id, dedupe_key)
    );

    CREATE INDEX ix_notifications_user_created ON notifications (user_id, created_at DESC);
    CREATE INDEX ix_notifications_user_unread ON notifications (user_id) WHERE read_at IS NULL;

    CREATE TABLE push_deliveries (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      device_id uuid NOT NULL REFERENCES user_devices(id) ON DELETE CASCADE,
      expo_ticket_id text,
      status text NOT NULL CHECK (status IN ('queued', 'submitted', 'ticket_error', 'receipt_ok', 'receipt_error', 'device_invalid')),
      error_code text,
      attempts integer NOT NULL DEFAULT 0,
      next_retry_at timestamptz,
      submitted_at timestamptz,
      receipt_checked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX ix_push_deliveries_status_retry ON push_deliveries (status, next_retry_at);
    CREATE INDEX ix_push_deliveries_ticket ON push_deliveries (expo_ticket_id) WHERE expo_ticket_id IS NOT NULL;
    CREATE INDEX ix_push_deliveries_notification ON push_deliveries (notification_id);
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS push_deliveries CASCADE;
    DROP TABLE IF EXISTS notifications CASCADE;
  `);
}
