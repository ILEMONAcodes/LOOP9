export function up(pgm) {
  pgm.sql(`
    CREATE TABLE export_jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      requested_by uuid NOT NULL REFERENCES users(id),
      type text NOT NULL CHECK (type IN ('datev_lodas', 'datev_lug', 'timesheet_pdf', 'jobcost_csv')),
      params jsonb NOT NULL DEFAULT '{}'::jsonb,
      period_start date NOT NULL,
      period_end date NOT NULL,
      status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
      format_version text NOT NULL DEFAULT 'v1',
      source_snapshot_hash text,
      warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
      error_code text,
      error_detail text,
      attempts integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      started_at timestamptz,
      finished_at timestamptz,
      CHECK (period_end >= period_start)
    );
    CREATE INDEX ix_export_jobs_type_created ON export_jobs (type, created_at DESC);

    CREATE TABLE export_files (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      export_job_id uuid NOT NULL REFERENCES export_jobs(id),
      storage_key text NOT NULL,
      file_name text NOT NULL,
      content_type text NOT NULL,
      size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
      sha256 text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_export_files_job ON export_files (export_job_id);

    CREATE TABLE timesheets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      period_month date NOT NULL,
      status text NOT NULL DEFAULT 'generated'
        CHECK (status IN ('generated', 'employee_confirmed', 'finalized', 'superseded')),
      revision integer NOT NULL DEFAULT 1,
      export_file_id uuid REFERENCES export_files(id),
      document_sha256 text,
      generated_at timestamptz,
      employee_confirmed_at timestamptz,
      finalized_by uuid REFERENCES users(id),
      finalized_at timestamptz,
      supersedes_id uuid REFERENCES timesheets(id),
      UNIQUE (user_id, period_month, revision)
    );
    -- New revisions supersede previous ones; only the newest revision stays
    -- outside the superseded state.
    CREATE INDEX ix_timesheets_user_period ON timesheets (user_id, period_month DESC);
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS timesheets;
    DROP TABLE IF EXISTS export_files;
    DROP TABLE IF EXISTS export_jobs;
  `);
}
