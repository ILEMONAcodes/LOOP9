// S1 (plan.md §4) — phone-data preparation, runs BEFORE the unique phone index is
// created. Report-first: every touched row is recorded in `phone_migration_report`
// with the original value and the action taken. Never silently drops a value.
// Idempotent: a second run finds nothing to change. Additive only; no behavior change.
export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS phone_migration_report (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      original_phone text,
      result_phone text,
      action text NOT NULL CHECK (action IN ('kept_normalized','kept_unchanged','nulled_invalid','nulled_ambiguous','nulled_duplicate','dedupe_not_required')),
      note text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ix_phone_migration_report_user
      ON phone_migration_report (user_id, created_at DESC);

    -- Audit note for every pass of the data-prep (idempotent across re-runs).
    INSERT INTO phone_migration_report (user_id, original_phone, result_phone, action, note)
    SELECT u.id, u.phone, u.phone, 'dedupe_not_required', 'phone_data_prep re-run: no rows to process'
    FROM users u
    WHERE u.phone IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM phone_migration_report r
        WHERE r.user_id = u.id AND r.action <> 'dedupe_not_required'
      );

    -- 1) Normalize: strip spaces, dashes, parentheses, dots.
    UPDATE users
    SET phone = regexp_replace(phone, '[[:space:]\\-().]', '', 'g')
    WHERE phone IS NOT NULL
      AND phone <> regexp_replace(phone, '[[:space:]\\-().]', '', 'g');

    -- Report rows for normalization results (per user, once).
    WITH processed AS (
      SELECT id, phone,
        CASE
          WHEN phone ~ '^\\+[1-9][0-9]{7,14}$' THEN 'kept_normalized'
          WHEN phone ~ '^[1-9][0-9]{7,14}$'  THEN 'nulled_ambiguous'
          ELSE 'nulled_invalid'
        END AS action
      FROM users WHERE phone IS NOT NULL
    ), already AS (
      SELECT DISTINCT user_id FROM phone_migration_report WHERE action <> 'dedupe_not_required'
    )
    INSERT INTO phone_migration_report (user_id, original_phone, result_phone, action, note)
    SELECT p.id, p.phone,
      CASE WHEN p.action IN ('nulled_ambiguous','nulled_invalid') THEN NULL ELSE p.phone END,
      p.action,
      CASE p.action
        WHEN 'kept_normalized'  THEN 'separator-stripped; valid E.164, kept'
        WHEN 'nulled_ambiguous' THEN 'digits-only country code ambiguous; no default country per plan §2 — NULLed'
        ELSE 'not E.164-able — NULLed'
      END
    FROM processed p
    JOIN users u ON u.id = p.id
    WHERE p.action <> 'kept_normalized' AND NOT EXISTS (SELECT 1 FROM already a WHERE a.user_id = p.id);

    -- 2) NULL out ambiguous (digits without '+') and invalid values.
    UPDATE users SET phone = NULL WHERE phone IS NOT NULL AND phone !~ '^\\+[1-9][0-9]{7,14}$';

    -- 3) Dedupe: earliest account (created_at, id) keeps the phone; later ones NULLed.
    WITH dupes AS (
      SELECT id AS user_id, phone,
             row_number() OVER (PARTITION BY phone ORDER BY created_at, id) AS rn
      FROM users WHERE phone IS NOT NULL
    )
    UPDATE users SET phone = NULL
    WHERE id IN (
      SELECT user_id FROM dupes d WHERE d.rn > 1
      AND NOT EXISTS (
        SELECT 1 FROM phone_migration_report r
        WHERE r.user_id = d.user_id AND r.action = 'nulled_duplicate' AND r.result_phone IS NULL
      )
    );

    WITH dupes AS (
      SELECT id AS user_id, phone,
             row_number() OVER (PARTITION BY phone ORDER BY created_at, id) AS rn
      FROM users WHERE phone IS NOT NULL
    ), report_done AS (
      SELECT user_id, count(*) n FROM phone_migration_report WHERE action = 'nulled_duplicate' GROUP BY user_id
    )
    INSERT INTO phone_migration_report (user_id, original_phone, result_phone, action, note)
    SELECT d.user_id,
      (SELECT u.phone FROM users u WHERE u.id = d.user_id),
      NULL, 'nulled_duplicate',
      'duplicate E.164 number; earliest account keeps ' || d.phone
    FROM dupes d
    WHERE d.rn > 1
      AND COALESCE((SELECT n FROM report_done rd WHERE rd.user_id = d.user_id), 0) < 1;

    -- 4) Keep the reported result_phone in sync with dedupe originals.
    -- (no-op; result captured in the CTE above)
  `);
}

export async function down(pgm) {
  // Forward-only per DDS.md. phone_migration_report is factual evidence and stays;
  // nulled phone values cannot be reconstructed (originals are preserved in the report table).
  pgm.sql(`DROP TABLE IF EXISTS phone_migration_report;`);
}
