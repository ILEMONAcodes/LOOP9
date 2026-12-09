export function up(pgm) {
  pgm.sql(`
    -- Refuse to merge data from multiple organizations during the single-tenant cutover.
    DO $$
    DECLARE n integer;
    BEGIN
      SELECT count(*) INTO n FROM organizations;
      IF n > 1 THEN
        RAISE EXCEPTION 'Single-tenant migration requires organization data to be consolidated first (found % rows)', n;
      END IF;
    END $$;

    -- ID 1 is the only company settings row in the single-tenant schema.
    CREATE TABLE company_settings (
      id smallint PRIMARY KEY CHECK (id = 1),
      company_name text NOT NULL DEFAULT 'Counted Tech',
      timezone text NOT NULL DEFAULT 'Europe/Berlin',
      holiday_region text,
      settings jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO company_settings (id, company_name, timezone, holiday_region, settings)
    SELECT 1, name, timezone, holiday_region, settings FROM organizations
    ORDER BY created_at LIMIT 1;
    INSERT INTO company_settings (id) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM company_settings);

    DO $$
    DECLARE r record;
    BEGIN
      FOR r IN
        SELECT table_schema, table_name FROM information_schema.columns
        WHERE column_name = 'organization_id' AND table_schema = current_schema()
      LOOP
        EXECUTE format('ALTER TABLE %I.%I DROP COLUMN organization_id CASCADE', r.table_schema, r.table_name);
      END LOOP;
    END $$;
    DROP TABLE organizations;

    ALTER TABLE users ADD CONSTRAINT uq_users_personnel_number UNIQUE (personnel_number);
    CREATE INDEX ix_users_role_status ON users (role, status);
    ALTER TABLE clients ADD CONSTRAINT uq_clients_external_ref UNIQUE (external_ref);
    CREATE INDEX ix_clients_name ON clients (name) WHERE deleted_at IS NULL;
    ALTER TABLE projects ADD CONSTRAINT uq_projects_code UNIQUE (code);
    ALTER TABLE projects ADD CONSTRAINT fk_projects_client FOREIGN KEY (client_id) REFERENCES clients(id);
    CREATE INDEX ix_projects_status ON projects (status) WHERE deleted_at IS NULL;
    ALTER TABLE vehicles ADD CONSTRAINT uq_vehicles_plate UNIQUE (plate);
    CREATE INDEX ix_vehicles_plate ON vehicles (plate) WHERE deleted_at IS NULL;

    ALTER TABLE vehicle_assignments
      ADD CONSTRAINT fk_vehicle_assignments_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
      ADD CONSTRAINT fk_vehicle_assignments_user FOREIGN KEY (user_id) REFERENCES users(id),
      ADD CONSTRAINT ex_vehicle_assignments_vehicle_dates EXCLUDE USING gist
        (vehicle_id WITH =, (daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]')) WITH &&),
      ADD CONSTRAINT ex_vehicle_assignments_user_dates EXCLUDE USING gist
        (user_id WITH =, (daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]')) WITH &&);
    CREATE INDEX ix_vehicle_assignments_user ON vehicle_assignments (user_id, valid_from DESC);
    ALTER TABLE user_cost_rates
      ADD CONSTRAINT fk_user_cost_rates_user FOREIGN KEY (user_id) REFERENCES users(id),
      ADD CONSTRAINT ex_user_cost_rates_dates EXCLUDE USING gist
        (user_id WITH =, (daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]')) WITH &&);
    CREATE INDEX ix_user_cost_rates_user ON user_cost_rates (user_id, valid_from DESC);
    ALTER TABLE user_devices
      ADD CONSTRAINT fk_user_devices_user FOREIGN KEY (user_id) REFERENCES users(id),
      ADD CONSTRAINT uq_user_devices_device UNIQUE (user_id, device_id);
    ALTER TABLE refresh_tokens ADD CONSTRAINT fk_refresh_tokens_user FOREIGN KEY (user_id) REFERENCES users(id);
    CREATE INDEX ix_refresh_tokens_user ON refresh_tokens (user_id);

    ALTER TABLE work_shifts ADD CONSTRAINT fk_work_shifts_user FOREIGN KEY (user_id) REFERENCES users(id);
    CREATE INDEX ix_work_shifts_work_date ON work_shifts (work_date);
    ALTER TABLE time_entries
      ADD CONSTRAINT fk_time_entries_shift FOREIGN KEY (shift_id) REFERENCES work_shifts(id),
      ADD CONSTRAINT fk_time_entries_user FOREIGN KEY (user_id) REFERENCES users(id),
      ADD CONSTRAINT fk_time_entries_project FOREIGN KEY (project_id) REFERENCES projects(id),
      ADD CONSTRAINT fk_time_entries_supersedes FOREIGN KEY (supersedes_id) REFERENCES time_entries(id),
      ADD CONSTRAINT fk_time_entries_creator FOREIGN KEY (created_by) REFERENCES users(id);
    CREATE INDEX ix_time_entries_user_started ON time_entries (user_id, started_at);
    CREATE INDEX ix_time_entries_project_started ON time_entries (project_id, started_at);
    CREATE INDEX ix_time_entries_shift ON time_entries (shift_id);
    ALTER TABLE time_corrections
      ADD CONSTRAINT fk_time_corrections_original FOREIGN KEY (original_entry_id) REFERENCES time_entries(id),
      ADD CONSTRAINT fk_time_corrections_new FOREIGN KEY (new_entry_id) REFERENCES time_entries(id),
      ADD CONSTRAINT fk_time_corrections_actor FOREIGN KEY (actor_id) REFERENCES users(id);
    CREATE INDEX ix_time_corrections_created ON time_corrections (created_at DESC);
    ALTER TABLE audit_log ADD CONSTRAINT fk_audit_log_actor FOREIGN KEY (actor_id) REFERENCES users(id);
    CREATE INDEX ix_audit_log_at ON audit_log (at DESC);
    CREATE INDEX ix_audit_log_entity ON audit_log (entity_type, entity_id);
    ALTER TABLE chat_rooms
      ADD CONSTRAINT fk_chat_rooms_project FOREIGN KEY (project_id) REFERENCES projects(id),
      ADD CONSTRAINT fk_chat_rooms_creator FOREIGN KEY (created_by) REFERENCES users(id),
      ADD CONSTRAINT uq_chat_rooms_dm_key UNIQUE (dm_key);
    ALTER TABLE chat_members
      ADD CONSTRAINT fk_chat_members_room FOREIGN KEY (room_id) REFERENCES chat_rooms(id),
      ADD CONSTRAINT fk_chat_members_user FOREIGN KEY (user_id) REFERENCES users(id);
    CREATE INDEX ix_chat_members_user ON chat_members (user_id) WHERE left_at IS NULL;

    ALTER TABLE domain_outbox RENAME TO outbox_events;
    ALTER INDEX ix_domain_outbox_unpublished RENAME TO ix_outbox_events_unpublished;
    ALTER TABLE outbox_events RENAME COLUMN attempts TO publish_attempts;
    ALTER TABLE outbox_events
      ADD COLUMN event_version smallint NOT NULL DEFAULT 1,
      ADD COLUMN occurred_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN aggregate_seq bigint,
      ADD COLUMN actor_id uuid,
      ADD COLUMN actor_role text,
      ADD COLUMN source text NOT NULL DEFAULT 'api' CHECK (source IN ('api','sync','job','system')),
      ADD COLUMN correlation_id uuid NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN causation_id uuid,
      ADD COLUMN last_error text;

    CREATE TABLE consumed_events (
      consumer text NOT NULL,
      event_id uuid NOT NULL REFERENCES outbox_events(id),
      consumed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (consumer, event_id)
    );
    CREATE TABLE dead_letter_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      consumer text NOT NULL,
      event_id uuid NOT NULL REFERENCES outbox_events(id),
      event_type text NOT NULL,
      error text NOT NULL,
      attempts integer NOT NULL,
      failed_at timestamptz NOT NULL DEFAULT now(),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','replayed','discarded')),
      replayed_at timestamptz,
      replayed_by uuid REFERENCES users(id)
    );
    CREATE INDEX ix_dead_letter_events_status ON dead_letter_events (status, failed_at DESC);
  `);
}

export function down() {
  // Forward-only schema transition; restoring organization_id requires an explicit data migration.
}
