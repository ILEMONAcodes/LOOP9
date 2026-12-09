// One app, many companies. Existing rows stay and belong to the company
// already stored in company_settings. A later Lulu login creates the next one.
export const shorthands = undefined;

const TENANT_TABLES = [
  'users',
  'clients',
  'projects',
  'vehicles',
  'vehicle_assignments',
  'user_cost_rates',
  'user_devices',
  'materials',
  'material_consumptions',
  'job_titles',
  'work_shifts',
  'time_entries',
  'time_corrections',
  'leave_requests',
  'leave_day_allocations',
  'leave_balances',
  'leave_ledger_entries',
  'tasks',
  'task_checklist_items',
  'task_events',
  'chat_rooms',
  'chat_members',
  'chat_messages',
  'project_memberships',
  'document_folders',
  'documents',
  'document_shares',
  'media_attachments',
  'notifications',
  'push_deliveries',
  'export_jobs',
  'export_files',
  'timesheets',
  'audit_log',
  'activity_log',
  'geofence_verifications',
  'sync_ledger',
  'sync_conflicts',
  'project_schedule',
  'project_schedule_rows',
  'project_assignments',
  'phone_verifications',
  'password_resets',
  'refresh_tokens',
  'external_identities',
  'company_settings',
  'oidc_handoffs',
];

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE organizations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      timezone text NOT NULL DEFAULT 'Europe/Berlin',
      holiday_region text,
      settings jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    INSERT INTO organizations (name, timezone, holiday_region, settings)
    SELECT company_name, timezone, holiday_region, settings
    FROM company_settings
    WHERE id = 1;

    INSERT INTO organizations (name)
    SELECT 'Counted Tech'
    WHERE NOT EXISTS (SELECT 1 FROM organizations);
  `);

  pgm.sql(`
    DO $migrate$
    DECLARE
      org uuid;
      tbl text;
      tables text[] := ARRAY[${TENANT_TABLES.map((name) => `'${name}'`).join(', ')}];
    BEGIN
      SELECT id INTO org FROM organizations ORDER BY created_at LIMIT 1;
      IF org IS NULL THEN
        RAISE EXCEPTION 'multi-organization migration could not create the first organization';
      END IF;

      FOREACH tbl IN ARRAY tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NULL THEN
          CONTINUE;
        END IF;
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'organization_id'
        ) THEN
          CONTINUE;
        END IF;

        EXECUTE format('ALTER TABLE %I ADD COLUMN organization_id uuid', tbl);
        EXECUTE format('UPDATE %I SET organization_id = $1', tbl) USING org;
        EXECUTE format('ALTER TABLE %I ALTER COLUMN organization_id SET NOT NULL', tbl);
        EXECUTE format(
          'ALTER TABLE %I ALTER COLUMN organization_id SET DEFAULT NULLIF(current_setting(''app.organization_id'', true), '''')::uuid',
          tbl
        );
        EXECUTE format(
          'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id) REFERENCES organizations(id)',
          tbl, 'fk_' || tbl || '_organization'
        );
        EXECUTE format('CREATE INDEX %I ON %I (organization_id)', 'ix_' || tbl || '_organization', tbl);
      END LOOP;
    END
    $migrate$;
  `);

  pgm.sql(`
    DO $checks$
    DECLARE r record;
    BEGIN
      IF to_regclass('public.company_settings') IS NOT NULL THEN
        FOR r IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'company_settings'::regclass AND contype = 'c'
        LOOP
          EXECUTE format('ALTER TABLE company_settings DROP CONSTRAINT %I', r.conname);
        END LOOP;
      END IF;
    END
    $checks$;

    CREATE SEQUENCE IF NOT EXISTS company_settings_id_seq;
    ALTER SEQUENCE company_settings_id_seq OWNED BY company_settings.id;
    SELECT setval(
      'company_settings_id_seq',
      COALESCE((SELECT MAX(id) FROM company_settings), 1)
    );
    ALTER TABLE company_settings
      ALTER COLUMN id SET DEFAULT nextval('company_settings_id_seq')::smallint;
    ALTER TABLE company_settings
      ADD CONSTRAINT uq_company_settings_organization UNIQUE (organization_id);

    INSERT INTO company_settings (organization_id, company_name, timezone, holiday_region, settings)
    SELECT o.id, o.name, o.timezone, o.holiday_region, o.settings
    FROM organizations o
    WHERE NOT EXISTS (
      SELECT 1 FROM company_settings c WHERE c.organization_id = o.id
    );

    DROP INDEX IF EXISTS ux_users_email_not_null;
    CREATE UNIQUE INDEX ux_users_email_not_null
      ON users (organization_id, email) WHERE email IS NOT NULL;
    DROP INDEX IF EXISTS ux_users_phone;
    CREATE UNIQUE INDEX ux_users_phone
      ON users (organization_id, phone) WHERE phone IS NOT NULL;

    ALTER TABLE users DROP CONSTRAINT IF EXISTS uq_users_personnel_number;
    ALTER TABLE users
      ADD CONSTRAINT uq_users_personnel_number UNIQUE (organization_id, personnel_number);
    ALTER TABLE clients DROP CONSTRAINT IF EXISTS uq_clients_external_ref;
    ALTER TABLE clients
      ADD CONSTRAINT uq_clients_external_ref UNIQUE (organization_id, external_ref);
    ALTER TABLE projects DROP CONSTRAINT IF EXISTS uq_projects_code;
    ALTER TABLE projects ADD CONSTRAINT uq_projects_code UNIQUE (organization_id, code);
    ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS uq_vehicles_plate;
    ALTER TABLE vehicles ADD CONSTRAINT uq_vehicles_plate UNIQUE (organization_id, plate);

    DROP INDEX IF EXISTS ix_job_titles_name;
    CREATE UNIQUE INDEX ix_job_titles_name
      ON job_titles (organization_id, lower(name)) WHERE deleted_at IS NULL;

    DO $identities$
    DECLARE r record;
    BEGIN
      IF to_regclass('public.external_identities') IS NOT NULL THEN
        FOR r IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'external_identities'::regclass AND contype = 'u'
        LOOP
          EXECUTE format('ALTER TABLE external_identities DROP CONSTRAINT %I', r.conname);
        END LOOP;
        CREATE UNIQUE INDEX uq_external_identities_org_subject
          ON external_identities (organization_id, issuer, subject);
      END IF;
    END
    $identities$;

    ALTER TABLE organization_external_ids
      ADD COLUMN IF NOT EXISTS organization_id uuid;
    UPDATE organization_external_ids
    SET organization_id = (SELECT id FROM organizations ORDER BY created_at LIMIT 1)
    WHERE organization_id IS NULL;
    ALTER TABLE organization_external_ids
      ALTER COLUMN organization_id SET NOT NULL;
    ALTER TABLE organization_external_ids
      DROP CONSTRAINT IF EXISTS fk_organization_external_ids_organization;
    ALTER TABLE organization_external_ids
      ADD CONSTRAINT fk_organization_external_ids_organization
      FOREIGN KEY (organization_id) REFERENCES organizations(id);
    DROP INDEX IF EXISTS ux_organization_external_ids_singleton;

    CREATE OR REPLACE FUNCTION app_org_visible(row_org uuid) RETURNS boolean
    LANGUAGE sql STABLE AS $$
      SELECT current_setting('app.tenant_scope', true) = 'all'
          OR row_org = NULLIF(current_setting('app.organization_id', true), '')::uuid
    $$;
  `);

  pgm.sql(`
    DO $policies$
    DECLARE tbl text;
    tables text[] := ARRAY[${TENANT_TABLES.map((name) => `'${name}'`).join(', ')}];
    BEGIN
      FOREACH tbl IN ARRAY tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NULL THEN
          CONTINUE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'organization_id'
        ) THEN
          CONTINUE;
        END IF;
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
        EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', tbl);
        EXECUTE format(
          'CREATE POLICY org_isolation ON %I USING (app_org_visible(organization_id)) WITH CHECK (app_org_visible(organization_id))',
          tbl
        );
      END LOOP;
    END
    $policies$;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DO $policies$
    DECLARE tbl text;
    tables text[] := ARRAY[${TENANT_TABLES.map((name) => `'${name}'`).join(', ')}];
    BEGIN
      FOREACH tbl IN ARRAY tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NULL THEN
          CONTINUE;
        END IF;
        EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', tbl);
        EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', tbl);
      END LOOP;
    END
    $policies$;

    DROP FUNCTION IF EXISTS app_org_visible(uuid);
    DROP INDEX IF EXISTS uq_external_identities_org_subject;
    ALTER TABLE external_identities
      ADD CONSTRAINT external_identities_issuer_subject_key UNIQUE (issuer, subject);

    DROP INDEX IF EXISTS ux_organization_external_ids_singleton;
    CREATE UNIQUE INDEX ux_organization_external_ids_singleton
      ON organization_external_ids ((true));
    ALTER TABLE organization_external_ids
      DROP CONSTRAINT IF EXISTS fk_organization_external_ids_organization;
    ALTER TABLE organization_external_ids DROP COLUMN IF EXISTS organization_id;

    DROP INDEX IF EXISTS ix_job_titles_name;
    CREATE UNIQUE INDEX ix_job_titles_name ON job_titles (lower(name)) WHERE deleted_at IS NULL;
    ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS uq_vehicles_plate;
    ALTER TABLE vehicles ADD CONSTRAINT uq_vehicles_plate UNIQUE (plate);
    ALTER TABLE projects DROP CONSTRAINT IF EXISTS uq_projects_code;
    ALTER TABLE projects ADD CONSTRAINT uq_projects_code UNIQUE (code);
    ALTER TABLE clients DROP CONSTRAINT IF EXISTS uq_clients_external_ref;
    ALTER TABLE clients ADD CONSTRAINT uq_clients_external_ref UNIQUE (external_ref);
    ALTER TABLE users DROP CONSTRAINT IF EXISTS uq_users_personnel_number;
    ALTER TABLE users ADD CONSTRAINT uq_users_personnel_number UNIQUE (personnel_number);
    DROP INDEX IF EXISTS ux_users_phone;
    CREATE UNIQUE INDEX ux_users_phone ON users (phone) WHERE phone IS NOT NULL;
    DROP INDEX IF EXISTS ux_users_email_not_null;
    CREATE UNIQUE INDEX ux_users_email_not_null ON users (email) WHERE email IS NOT NULL;

    ALTER TABLE company_settings DROP CONSTRAINT IF EXISTS uq_company_settings_organization;
    ALTER TABLE company_settings ALTER COLUMN id DROP DEFAULT;
    DROP SEQUENCE IF EXISTS company_settings_id_seq;
    DELETE FROM company_settings WHERE id <> 1;
    ALTER TABLE company_settings ADD CONSTRAINT company_settings_id_check CHECK (id = 1);

    DO $columns$
    DECLARE tbl text;
    tables text[] := ARRAY[${TENANT_TABLES.map((name) => `'${name}'`).join(', ')}];
    BEGIN
      FOREACH tbl IN ARRAY tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NULL THEN
          CONTINUE;
        END IF;
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', tbl, 'fk_' || tbl || '_organization');
        EXECUTE format('DROP INDEX IF EXISTS %I', 'ix_' || tbl || '_organization');
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'organization_id'
        ) THEN
          EXECUTE format('ALTER TABLE %I DROP COLUMN organization_id', tbl);
        END IF;
      END LOOP;
    END
    $columns$;

    DROP TABLE IF EXISTS organizations;
  `);
}
