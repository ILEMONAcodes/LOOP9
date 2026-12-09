// plan.md decisions 7 + T6 — task/profile media scopes (B1) and me-fields.
// `media_attachments` widens: room_id becomes nullable, task_id joins it, and an
// explicit `scope` column with scoped CHECKs prevents chat/task/profile
// cross-wiring. `users` gains the driver's-license flag + avatar reference
// (reports.md backlog items R8/R9). The existing chat scope keeps its exact
// shape for all current rows: scope is defaulted to 'chat' and the chat CHECK
// is satisfied by the pre-existing room_id NOT NULL data.
export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE media_attachments
      ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES tasks(id),
      ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'chat';
    ALTER TABLE media_attachments ALTER COLUMN room_id DROP NOT NULL;
    ALTER TABLE media_attachments ADD CONSTRAINT media_attachments_scope_check
      CHECK (
        (scope = 'chat' AND room_id IS NOT NULL AND task_id IS NULL)
        OR (scope = 'task' AND task_id IS NOT NULL AND room_id IS NULL)
        OR (scope = 'profile' AND room_id IS NULL AND task_id IS NULL)
      );
    CREATE INDEX IF NOT EXISTS ix_media_attachments_task
      ON media_attachments (task_id, status);
    CREATE INDEX IF NOT EXISTS ix_media_attachments_profile
      ON media_attachments (uploader_id) WHERE scope = 'profile';

    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS driver_license boolean,
      ADD COLUMN IF NOT EXISTS avatar_media_id uuid;
  `);
}

export async function down(pgm) {
  // Dev-only per DDS forward-only policy; production rollback = snapshot restore.
  pgm.sql(`
    ALTER TABLE users
      DROP COLUMN IF EXISTS avatar_media_id,
      DROP COLUMN IF EXISTS driver_license;
    DROP INDEX IF EXISTS ix_media_attachments_profile;
    DROP INDEX IF EXISTS ix_media_attachments_task;
    ALTER TABLE media_attachments DROP CONSTRAINT IF EXISTS media_attachments_scope_check;
    ALTER TABLE media_attachments DROP COLUMN IF EXISTS scope;
    ALTER TABLE media_attachments DROP COLUMN IF EXISTS task_id;
    -- Only safe when no task/profile rows exist (dev).
    ALTER TABLE media_attachments ALTER COLUMN room_id SET NOT NULL;
  `);
}
