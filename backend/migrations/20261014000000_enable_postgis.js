export function up(pgm) {
  pgm.sql('CREATE EXTENSION IF NOT EXISTS postgis');
  pgm.sql('CREATE EXTENSION IF NOT EXISTS btree_gist');
  pgm.sql('CREATE EXTENSION IF NOT EXISTS pgcrypto');
}

// These shared database extensions may be required by tables and other tools.
// Keep them installed when rolling this migration back.
export function down() {}
