/**
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
export function up(pgm) {
  pgm.sql(`
    -- Ensure chat_members has canonical last_read_seq and remove legacy last_read_message_id if present
    ALTER TABLE chat_members ADD COLUMN IF NOT EXISTS last_read_seq bigint NOT NULL DEFAULT 0;
    ALTER TABLE chat_members DROP COLUMN IF EXISTS last_read_message_id;

    -- Chat messages table
    CREATE TABLE IF NOT EXISTS chat_messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      room_id uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      sender_id uuid NOT NULL REFERENCES users(id),
      client_message_id uuid NOT NULL,
      body text NOT NULL CHECK (char_length(body) <= 4000),
      seq bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      CONSTRAINT uq_chat_messages_room_seq UNIQUE (room_id, seq),
      CONSTRAINT uq_chat_messages_client_id UNIQUE (room_id, sender_id, client_message_id)
    );

    CREATE INDEX IF NOT EXISTS ix_chat_messages_room_seq ON chat_messages (room_id, seq DESC);
    CREATE INDEX IF NOT EXISTS ix_chat_messages_sender ON chat_messages (sender_id, created_at DESC);

    -- Media attachments table
    CREATE TABLE IF NOT EXISTS media_attachments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      uploader_id uuid NOT NULL REFERENCES users(id),
      message_id uuid REFERENCES chat_messages(id) ON DELETE SET NULL,
      room_id uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      storage_key text NOT NULL,
      bucket text NOT NULL,
      content_type text NOT NULL,
      size_bytes bigint NOT NULL,
      sha256 text,
      status text NOT NULL CHECK (status IN ('pending', 'ready', 'rejected', 'deleted')),
      width integer,
      height integer,
      expires_pending_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_media_attachments_bucket_key UNIQUE (bucket, storage_key)
    );

    CREATE INDEX IF NOT EXISTS ix_media_attachments_room_status ON media_attachments (room_id, status);
    CREATE INDEX IF NOT EXISTS ix_media_attachments_message_id ON media_attachments (message_id);
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS media_attachments CASCADE;
    DROP TABLE IF EXISTS chat_messages CASCADE;
    ALTER TABLE chat_members DROP COLUMN IF EXISTS last_read_seq;
  `);
}
