// The database owner bypasses row level security, so policies never apply to the
// application connection. Requests assume this role for the length of one
// transaction. The owner keeps its own privileges for migrations.
export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN
        CREATE ROLE app_tenant NOLOGIN NOBYPASSRLS;
      END IF;
    END $$;

    GRANT app_tenant TO CURRENT_USER;
    GRANT USAGE ON SCHEMA public TO app_tenant;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_tenant;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_tenant;
    GRANT EXECUTE ON FUNCTION app_org_visible(uuid) TO app_tenant;

    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_tenant;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO app_tenant;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM app_tenant;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      REVOKE USAGE, SELECT ON SEQUENCES FROM app_tenant;
    REVOKE app_tenant FROM CURRENT_USER;
    DROP OWNED BY app_tenant;
    DROP ROLE IF EXISTS app_tenant;
  `);
}
