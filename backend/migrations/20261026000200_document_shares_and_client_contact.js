/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  pgm.sql(`
    -- 1. Add contact fields to clients table
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS contact_name text;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS email text;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS phone text;

    -- 2. Create document_shares table for tracking documents delivered to clients
    CREATE TABLE IF NOT EXISTS document_shares (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      shared_by uuid NOT NULL REFERENCES users(id),
      message text,
      shared_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS ix_document_shares_doc_client ON document_shares(document_id, client_id);
    CREATE INDEX IF NOT EXISTS ix_document_shares_client ON document_shares(client_id, shared_at DESC);

    -- 3. Provide standard starter company document folders (if created_by user exists)
    DO $$
    DECLARE
      first_user_id uuid;
    BEGIN
      SELECT id INTO first_user_id FROM users WHERE role IN ('owner', 'manager') AND status = 'active' ORDER BY created_at ASC LIMIT 1;
      IF first_user_id IS NOT NULL THEN
        INSERT INTO document_folders (name, parent_id, created_by)
        SELECT f.name, NULL, first_user_id
        FROM (VALUES
          ('Project Plans & Blueprints'),
          ('Site Safety & Regulations'),
          ('Material Specs & Deliveries'),
          ('Machinery & Equipment Guides')
        ) AS f(name)
        WHERE NOT EXISTS (
          SELECT 1 FROM document_folders df WHERE df.name = f.name AND df.parent_id IS NULL
        );
      END IF;
    END $$;
  `);
}

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function down(pgm) {
  // Forward-only migration pattern per repository convention
}
