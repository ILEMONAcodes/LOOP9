export function up(pgm) {
  pgm.sql(`
    CREATE TABLE work_shifts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      user_id uuid NOT NULL,
      started_at timestamptz NOT NULL,
      ended_at timestamptz,
      current_state text NOT NULL CHECK (current_state IN ('working', 'driving', 'break', 'stopped')),
      state_changed_at timestamptz NOT NULL,
      work_date date NOT NULL,
      needs_review boolean NOT NULL DEFAULT false,
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (organization_id, id),
      FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id),
      CHECK (ended_at IS NULL OR ended_at >= started_at)
    );
    CREATE UNIQUE INDEX ux_work_shifts_one_open_per_user
      ON work_shifts (user_id) WHERE ended_at IS NULL;
    CREATE INDEX ix_work_shifts_org_work_date ON work_shifts (organization_id, work_date);
    CREATE INDEX ix_work_shifts_user_started ON work_shifts (user_id, started_at DESC);

    CREATE TABLE time_entries (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      shift_id uuid NOT NULL,
      user_id uuid NOT NULL,
      type text NOT NULL CHECK (type IN ('work', 'travel', 'break')),
      project_id uuid,
      started_at timestamptz NOT NULL,
      ended_at timestamptz,
      duration_seconds integer,
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded', 'voided')),
      supersedes_id uuid,
      is_verified_onsite boolean NOT NULL DEFAULT false,
      source text NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'sync', 'correction')),
      claimed_started_at timestamptz,
      sync_event_id uuid,
      created_by uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (organization_id, id),
      FOREIGN KEY (organization_id, shift_id) REFERENCES work_shifts(organization_id, id),
      FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id),
      FOREIGN KEY (organization_id, project_id) REFERENCES projects(organization_id, id),
      FOREIGN KEY (organization_id, supersedes_id) REFERENCES time_entries(organization_id, id),
      FOREIGN KEY (organization_id, created_by) REFERENCES users(organization_id, id),
      CHECK (ended_at IS NULL OR ended_at >= started_at),
      CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
      CHECK (ended_at IS NULL OR duration_seconds IS NOT NULL),
      CHECK (type <> 'travel' OR project_id IS NOT NULL),
      CHECK (type <> 'break' OR project_id IS NULL)
    );
    CREATE UNIQUE INDEX ux_time_entries_one_open_per_user
      ON time_entries (user_id) WHERE ended_at IS NULL AND status = 'active';
    CREATE INDEX ix_time_entries_org_user_started
      ON time_entries (organization_id, user_id, started_at);
    CREATE INDEX ix_time_entries_org_project_started
      ON time_entries (organization_id, project_id, started_at);
    CREATE INDEX ix_time_entries_shift ON time_entries (organization_id, shift_id);
    ALTER TABLE time_entries ADD CONSTRAINT ex_time_entries_no_active_overlap
      EXCLUDE USING gist (
        user_id WITH =,
        (tstzrange(started_at, COALESCE(ended_at, 'infinity'::timestamptz), '[)')) WITH &&
      ) WHERE (status = 'active');

    CREATE TABLE time_corrections (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      original_entry_id uuid,
      new_entry_id uuid,
      actor_id uuid NOT NULL,
      operation text NOT NULL CHECK (operation IN ('adjust_times', 'void', 'insert_segment')),
      reason text NOT NULL,
      employee_notified_at timestamptz,
      disputed boolean NOT NULL DEFAULT false,
      dispute_note text,
      created_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (organization_id, original_entry_id) REFERENCES time_entries(organization_id, id),
      FOREIGN KEY (organization_id, new_entry_id) REFERENCES time_entries(organization_id, id),
      FOREIGN KEY (organization_id, actor_id) REFERENCES users(organization_id, id),
      CHECK (operation = 'insert_segment' OR original_entry_id IS NOT NULL)
    );
    CREATE INDEX ix_time_corrections_org_created ON time_corrections (organization_id, created_at DESC);

    CREATE TABLE domain_outbox (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      event_type text NOT NULL,
      aggregate_type text NOT NULL,
      aggregate_id uuid NOT NULL,
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      published_at timestamptz,
      attempts integer NOT NULL DEFAULT 0
    );
    CREATE INDEX ix_domain_outbox_unpublished ON domain_outbox (created_at)
      WHERE published_at IS NULL;

    CREATE TRIGGER trg_work_shifts_updated_at BEFORE UPDATE ON work_shifts
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
}

export function down() {
  // Forward-only migration; apply a reviewed follow-up migration to change schema.
}
