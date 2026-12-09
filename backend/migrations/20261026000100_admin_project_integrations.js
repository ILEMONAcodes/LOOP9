export function up(pgm) {
  pgm.sql(`
    -- §7: admin-editable employee address (nullable for older accounts).
    ALTER TABLE users ADD COLUMN IF NOT EXISTS address text;

    -- §6A: work type (enum-like CHECK, no company-managed lookup needed).
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS work_type text
      CHECK (work_type IN ('wdvs', 'painting', 'renovation', 'demolition', 'other'));

    -- §6B: pricing fields (semantics deliberately unconstrained: storage only).
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS unit text;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS price_per numeric(12, 2);
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS eur_per_hour numeric(12, 2);

    -- §6C: project dates.
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS start_date date;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS end_date date;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS reminder_date date;

    -- §6D: work-time schedule (one record per project + one row per window/break).
    CREATE TABLE IF NOT EXISTS project_schedule (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      timecalculation boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    -- day_of_week: 1 = Monday … 7 = Sunday (ISO-8601, Europe/Berlin local times).
    CREATE TABLE IF NOT EXISTS project_schedule_rows (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      schedule_id uuid NOT NULL REFERENCES project_schedule(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('window', 'break')),
      day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
      start_time time NOT NULL,
      end_time time NOT NULL CHECK (end_time > start_time),
      position integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_schedule_row_position UNIQUE (schedule_id, position)
    );
    CREATE INDEX IF NOT EXISTS ix_schedule_rows_schedule ON project_schedule_rows (schedule_id);

    -- §6E: admin employee assignments, independent of task-assignee history.
    CREATE EXTENSION IF NOT EXISTS btree_gist;
    CREATE TABLE IF NOT EXISTS project_assignments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_date date NOT NULL,
      to_date date,
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ix_project_assignments_project ON project_assignments (project_id);
    CREATE INDEX IF NOT EXISTS ix_project_assignments_user ON project_assignments (user_id);

    -- Prevent duplicate/overlapping assignments for the same employee+project.
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'uq_project_assignments_period'
      ) THEN
        ALTER TABLE project_assignments ADD CONSTRAINT uq_project_assignments_period
          EXCLUDE USING gist (
            project_id WITH =,
            user_id WITH =,
            daterange(from_date, to_date, '[)') WITH &&
          );
      END IF;
    END $$;
  `);
}

export function down() {
  // Forward-only migration pattern per repository convention
}
