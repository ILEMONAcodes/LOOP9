/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  pgm.sql(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_iban text;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_bic text;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_account_holder text;
  `);
}

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function down(pgm) {
  pgm.sql(`
    ALTER TABLE users DROP COLUMN IF EXISTS bank_account_holder;
    ALTER TABLE users DROP COLUMN IF EXISTS bank_bic;
    ALTER TABLE users DROP COLUMN IF EXISTS bank_iban;
  `);
}
