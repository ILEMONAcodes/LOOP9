export function up(pgm) {
  pgm.sql(`
    CREATE TABLE tasks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title text NOT NULL,
      description text,
      priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
      assignee_id uuid REFERENCES users(id) ON DELETE SET NULL,
      due_date date,
      access_instructions text,
      created_by uuid NOT NULL REFERENCES users(id),
      started_at timestamptz,
      completed_at timestamptz,
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX ix_tasks_assignee_status ON tasks (assignee_id, status);
    CREATE INDEX ix_tasks_project ON tasks (project_id);

    CREATE TABLE task_checklist_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      position integer NOT NULL,
      label text NOT NULL,
      is_done boolean NOT NULL DEFAULT false,
      done_at timestamptz,
      done_by uuid REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_task_checklist_position UNIQUE (task_id, position)
    );

    CREATE INDEX ix_task_checklist_task ON task_checklist_items (task_id);

    CREATE TABLE task_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      from_status text,
      to_status text NOT NULL,
      actor_id uuid NOT NULL REFERENCES users(id),
      at timestamptz NOT NULL DEFAULT now(),
      via text NOT NULL DEFAULT 'online' CHECK (via IN ('online', 'sync'))
    );

    CREATE INDEX ix_task_events_task ON task_events (task_id, at DESC);
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS task_events CASCADE;
    DROP TABLE IF EXISTS task_checklist_items CASCADE;
    DROP TABLE IF EXISTS tasks CASCADE;
  `);
}
