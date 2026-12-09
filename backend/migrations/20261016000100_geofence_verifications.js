export function up(pgm) {
  pgm.sql(`
    CREATE TABLE geofence_verifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      time_entry_id uuid NOT NULL REFERENCES time_entries(id),
      user_id uuid NOT NULL REFERENCES users(id),
      project_id uuid REFERENCES projects(id),
      action text NOT NULL CHECK (action IN ('clock_in', 'site_arrival', 'site_departure', 'clock_out')),
      submitted_location geography(Point, 4326),
      accuracy_m numeric,
      captured_at timestamptz,
      distance_m numeric,
      radius_m integer NOT NULL,
      outcome text NOT NULL CHECK (outcome IN (
        'inside', 'outside', 'inconclusive_low_accuracy',
        'inconclusive_boundary', 'stale_location', 'no_location')),
      thresholds jsonb NOT NULL,
      location_purged_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (time_entry_id, action),
      -- Positional outcomes always carry the submitted location; no_location may not.
      CHECK (
        (submitted_location IS NULL AND accuracy_m IS NULL AND captured_at IS NULL AND distance_m IS NULL)
        OR (submitted_location IS NOT NULL AND accuracy_m IS NOT NULL AND captured_at IS NOT NULL)
      ),
      CHECK (
        outcome NOT IN ('inside', 'outside', 'inconclusive_boundary')
        OR distance_m IS NOT NULL
      )
    );

    -- The verification outcome is immutable once written (coordinates themselves
    -- are nulled later by the geo-purge job).
    CREATE OR REPLACE FUNCTION prevent_verification_outcome_change() RETURNS trigger AS $$
    BEGIN
      IF NEW.outcome IS DISTINCT FROM OLD.outcome THEN
        RAISE EXCEPTION 'geofence_verifications.outcome is immutable';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER trg_geofence_verifications_outcome_immutable
      BEFORE UPDATE ON geofence_verifications
      FOR EACH ROW EXECUTE FUNCTION prevent_verification_outcome_change();

    -- No GIST index on submitted_location (no spatial queries over employee locations, DDS 5).
    CREATE INDEX ix_geofence_verifications_user_created
      ON geofence_verifications (user_id, created_at);
    CREATE INDEX ix_geofence_verifications_purge
      ON geofence_verifications (created_at) WHERE submitted_location IS NOT NULL;
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS geofence_verifications;
    DROP FUNCTION IF EXISTS prevent_verification_outcome_change();
  `);
}
