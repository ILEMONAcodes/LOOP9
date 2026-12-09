export function up(pgm) {
  pgm.sql(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS address text;

    CREATE TABLE materials (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      sku text NOT NULL UNIQUE,
      name text NOT NULL,
      category text NOT NULL,
      unit text NOT NULL,
      available_quantity numeric(12,3) NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
      unit_price numeric(12,2),
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    );
    CREATE INDEX ix_materials_category_available ON materials(category, available_quantity)
      WHERE deleted_at IS NULL;

    CREATE TABLE material_consumptions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      client_request_id uuid UNIQUE,
      material_id uuid NOT NULL REFERENCES materials(id),
      task_id uuid REFERENCES tasks(id),
      project_id uuid REFERENCES projects(id),
      user_id uuid NOT NULL REFERENCES users(id),
      quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
      unit text NOT NULL,
      note text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_material_consumptions_task ON material_consumptions(task_id, created_at DESC);
    CREATE INDEX ix_material_consumptions_project ON material_consumptions(project_id, created_at DESC);
  `);
}

export function down(pgm) {
  pgm.sql('DROP TABLE IF EXISTS material_consumptions; DROP TABLE IF EXISTS materials;');
}
