/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  pgm.sql(`
    CREATE TABLE document_folders (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
      parent_id uuid REFERENCES document_folders(id) ON DELETE CASCADE,
      created_by uuid NOT NULL REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      folder_id uuid REFERENCES document_folders(id) ON DELETE SET NULL,
      name text NOT NULL,
      storage_key text NOT NULL UNIQUE,
      bucket text NOT NULL,
      content_type text NOT NULL,
      size_bytes bigint NOT NULL,
      status text NOT NULL DEFAULT 'ready' CHECK (status IN ('pending','ready','archived')),
      created_by uuid NOT NULL REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX documents_folder_idx ON documents(folder_id, status, name);
    CREATE INDEX document_folders_parent_idx ON document_folders(parent_id, name);
  `);
}

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function down(pgm) { pgm.sql('DROP TABLE IF EXISTS documents; DROP TABLE IF EXISTS document_folders;'); }
