// plan.md decision 4 / T5 — manual material consumption.
// `material_consumptions.material_id` becomes nullable; manual entries carry a
// free-text name + unit. Catalog rows keep `material_id` and all stock/idempotency
// semantics (no behavior change: stock decrement, version bump, conflicts, idempotent
// clientRequestId replay remain untouched). Attribution stays optional.
export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE material_consumptions ALTER COLUMN material_id DROP NOT NULL;
    ALTER TABLE material_consumptions ADD COLUMN IF NOT EXISTS manual_name text;
    ALTER TABLE material_consumptions ADD COLUMN IF NOT EXISTS manual_unit text;
    ALTER TABLE material_consumptions ADD CONSTRAINT material_consumptions_item_check
      CHECK (
        (material_id IS NOT NULL AND manual_name IS NULL AND manual_unit IS NULL)
        OR (material_id IS NULL AND manual_name IS NOT NULL)
      );
    CREATE INDEX IF NOT EXISTS ix_material_consumptions_manual
      ON material_consumptions (user_id, created_at DESC) WHERE material_id IS NULL;
  `);
}

export async function down(pgm) {
  // Dev-only per DDS forward-only policy.
  pgm.sql(`
    ALTER TABLE material_consumptions DROP CONSTRAINT IF EXISTS material_consumptions_item_check;
    ALTER TABLE material_consumptions DROP COLUMN IF EXISTS manual_unit;
    ALTER TABLE material_consumptions DROP COLUMN IF EXISTS manual_name;
    ALTER TABLE material_consumptions ALTER COLUMN material_id SET NOT NULL;
  `);
}
