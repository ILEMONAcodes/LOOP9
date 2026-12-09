export function up(pgm) {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TABLE clients (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      name text NOT NULL,
      external_ref text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      UNIQUE (organization_id, id),
      UNIQUE (organization_id, external_ref)
    );
    CREATE INDEX ix_clients_org_name ON clients (organization_id, name) WHERE deleted_at IS NULL;

    CREATE TABLE projects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      client_id uuid,
      name text NOT NULL,
      code text NOT NULL,
      address text,
      location geography(Point, 4326) NOT NULL,
      geofence_radius_m integer NOT NULL CHECK (geofence_radius_m BETWEEN 25 AND 2000),
      geofence_boundary geography(Polygon, 4326),
      access_instructions text,
      status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed', 'archived')),
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      UNIQUE (organization_id, id),
      UNIQUE (organization_id, code),
      FOREIGN KEY (organization_id, client_id) REFERENCES clients(organization_id, id)
    );
    CREATE INDEX ix_projects_location ON projects USING gist (location);
    CREATE INDEX ix_projects_org_status ON projects (organization_id, status) WHERE deleted_at IS NULL;

    CREATE TABLE vehicles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      plate text NOT NULL,
      label text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      UNIQUE (organization_id, id),
      UNIQUE (organization_id, plate)
    );
    CREATE INDEX ix_vehicles_org_plate ON vehicles (organization_id, plate) WHERE deleted_at IS NULL;

    CREATE TABLE vehicle_assignments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      vehicle_id uuid NOT NULL,
      user_id uuid NOT NULL,
      valid_from date NOT NULL,
      valid_to date,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK (valid_to IS NULL OR valid_to >= valid_from),
      FOREIGN KEY (organization_id, vehicle_id) REFERENCES vehicles(organization_id, id),
      FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id),
      EXCLUDE USING gist (
        organization_id WITH =,
        vehicle_id WITH =,
        (daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]')) WITH &&
      ),
      EXCLUDE USING gist (
        organization_id WITH =,
        user_id WITH =,
        (daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]')) WITH &&
      )
    );
    CREATE INDEX ix_vehicle_assignments_org_user ON vehicle_assignments (organization_id, user_id, valid_from DESC);

    CREATE TABLE user_cost_rates (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      user_id uuid NOT NULL,
      labor_rate_per_hour numeric(12,2) NOT NULL CHECK (labor_rate_per_hour >= 0),
      travel_rate_per_hour numeric(12,2) NOT NULL CHECK (travel_rate_per_hour >= 0),
      valid_from date NOT NULL,
      valid_to date,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK (valid_to IS NULL OR valid_to >= valid_from),
      FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id),
      EXCLUDE USING gist (
        organization_id WITH =,
        user_id WITH =,
        (daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]')) WITH &&
      )
    );
    CREATE INDEX ix_user_cost_rates_org_user ON user_cost_rates (organization_id, user_id, valid_from DESC);

    CREATE TABLE user_devices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      user_id uuid NOT NULL,
      device_id text NOT NULL,
      platform text NOT NULL CHECK (platform IN ('ios', 'android')),
      expo_push_token text NOT NULL UNIQUE,
      app_version text,
      is_active boolean NOT NULL DEFAULT true,
      invalidated_reason text,
      last_seen_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id),
      UNIQUE (organization_id, user_id, device_id)
    );

    CREATE TABLE chat_rooms (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      type text NOT NULL CHECK (type IN ('direct', 'group')),
      name text,
      project_id uuid,
      dm_key text,
      created_by uuid NOT NULL,
      last_seq bigint NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      UNIQUE (organization_id, id),
      UNIQUE (organization_id, dm_key),
      FOREIGN KEY (organization_id, project_id) REFERENCES projects(organization_id, id),
      FOREIGN KEY (organization_id, created_by) REFERENCES users(organization_id, id)
    );
    CREATE TABLE chat_members (
      organization_id uuid NOT NULL,
      room_id uuid NOT NULL,
      user_id uuid NOT NULL,
      role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'moderator')),
      joined_at timestamptz NOT NULL DEFAULT now(),
      left_at timestamptz,
      last_read_message_id uuid,
      last_read_at timestamptz,
      PRIMARY KEY (room_id, user_id),
      FOREIGN KEY (organization_id, room_id) REFERENCES chat_rooms(organization_id, id),
      FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id)
    );
    CREATE INDEX ix_chat_members_org_user ON chat_members (organization_id, user_id) WHERE left_at IS NULL;

    CREATE TRIGGER trg_clients_updated_at BEFORE UPDATE ON clients
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER trg_projects_updated_at BEFORE UPDATE ON projects
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER trg_vehicles_updated_at BEFORE UPDATE ON vehicles
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
}

export function down() {
  // Forward-only migration; remove these tables through a reviewed expand/contract migration.
}
