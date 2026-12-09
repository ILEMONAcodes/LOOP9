export function up(pgm) {
  pgm.sql(`
    CREATE TABLE leave_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type text NOT NULL CHECK (type IN ('vacation', 'overtime_compensation', 'sick')),
      start_date date NOT NULL,
      end_date date NOT NULL,
      first_day_part text NOT NULL CHECK (first_day_part IN ('full', 'am', 'pm')),
      last_day_part text NOT NULL CHECK (last_day_part IN ('full', 'am', 'pm')),
      days_requested numeric(4, 1) NOT NULL,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
      reason text,
      decided_by uuid REFERENCES users(id),
      decided_at timestamptz,
      decision_note text,
      client_request_id uuid NULL UNIQUE,
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_leave_requests_date_order CHECK (end_date >= start_date),
      CONSTRAINT chk_leave_requests_single_day_part CHECK (start_date <> end_date OR first_day_part = last_day_part),
      CONSTRAINT chk_leave_requests_multi_day_parts CHECK (start_date = end_date OR (first_day_part IN ('full', 'pm') AND last_day_part IN ('full', 'am')))
    );

    CREATE INDEX ix_leave_requests_user ON leave_requests (user_id, status);
    CREATE INDEX ix_leave_requests_dates ON leave_requests (start_date, end_date);

    CREATE TABLE leave_day_allocations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      leave_request_id uuid NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL,
      part text NOT NULL CHECK (part IN ('full', 'am', 'pm')),
      slot int4range GENERATED ALWAYS AS (
        CASE part
          WHEN 'am' THEN int4range(0, 1)
          WHEN 'pm' THEN int4range(1, 2)
          ELSE int4range(0, 2)
        END
      ) STORED,
      released_at timestamptz NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      EXCLUDE USING gist (user_id WITH =, day WITH =, slot WITH &&) WHERE (released_at IS NULL)
    );

    CREATE INDEX ix_leave_day_allocations_user_day ON leave_day_allocations (user_id, day);
    CREATE INDEX ix_leave_day_allocations_request ON leave_day_allocations (leave_request_id);

    CREATE TABLE leave_balances (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type text NOT NULL CHECK (type IN ('vacation', 'overtime_compensation')),
      year integer NOT NULL,
      entitled_days numeric(5, 1) NOT NULL DEFAULT 0,
      reserved_days numeric(5, 1) NOT NULL DEFAULT 0,
      used_days numeric(5, 1) NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_leave_balances UNIQUE (user_id, type, year)
    );

    CREATE INDEX ix_leave_balances_user_year ON leave_balances (user_id, year);

    CREATE TABLE leave_ledger_entries (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      balance_id uuid NOT NULL REFERENCES leave_balances(id) ON DELETE CASCADE,
      leave_request_id uuid REFERENCES leave_requests(id) ON DELETE SET NULL,
      kind text NOT NULL CHECK (kind IN ('entitlement', 'reservation', 'consumption', 'release', 'adjustment')),
      days numeric(5, 1) NOT NULL,
      actor_id uuid NOT NULL REFERENCES users(id),
      note text,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX ix_leave_ledger_balance ON leave_ledger_entries (balance_id);

    CREATE TABLE public_holidays (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      region text NOT NULL DEFAULT 'DE-BY',
      date date NOT NULL,
      name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_public_holidays_region_date UNIQUE (region, date)
    );

    CREATE INDEX ix_public_holidays_region ON public_holidays (region, date);
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS public_holidays CASCADE;
    DROP TABLE IF EXISTS leave_ledger_entries CASCADE;
    DROP TABLE IF EXISTS leave_balances CASCADE;
    DROP TABLE IF EXISTS leave_day_allocations CASCADE;
    DROP TABLE IF EXISTS leave_requests CASCADE;
  `);
}
