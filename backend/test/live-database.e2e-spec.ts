import { Pool } from 'pg';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const liveSuite = testDatabaseUrl ? describe : describe.skip;

liveSuite('Live Neon database integration', () => {
  let pool: Pool;

  beforeAll(() => {
    if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL is required for live database checks');
    const hostname = new URL(testDatabaseUrl).hostname;
    if (!hostname.endsWith('.neon.tech')) {
      throw new Error('TEST_DATABASE_URL must point to a Neon endpoint');
    }
    if (hostname.includes('-pooler')) {
      throw new Error('Use a direct Neon connection URL for schema and constraint checks');
    }
    pool = new Pool({
      connectionString: testDatabaseUrl,
      max: 2,
      connectionTimeoutMillis: 15_000,
      application_name: 'counted-tech-e2e-live',
    });
  }, 15_000);

  afterAll(async () => {
    await pool?.end();
  }, 2_000);

  it('has the expected migrated tables, PostGIS, constraints, and foreign keys', async () => {
    const { rows } = await pool.query<{
      postgis_version: string | null;
      tables: string[];
      organization_columns: string[];
      constraints: string[];
      indexes: string[];
    }>(`
      SELECT postgis_version() AS postgis_version,
        array_to_json(ARRAY(
          SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = ANY($1::text[])
          ORDER BY table_name
        )) AS tables,
        array_to_json(ARRAY(
          SELECT table_name || '.' || column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name IN ('organization_id', 'tenant_id')
          ORDER BY table_name, column_name
        )) AS organization_columns,
        array_to_json(ARRAY(
          SELECT conname FROM pg_constraint
          WHERE connamespace = 'public'::regnamespace
            AND conname = ANY($2::text[])
          ORDER BY conname
        )) AS constraints,
        array_to_json(ARRAY(
          SELECT indexname FROM pg_indexes
          WHERE schemaname = 'public' AND indexname = ANY($3::text[])
          ORDER BY indexname
        )) AS indexes
    `, [
      [
        'users', 'refresh_tokens', 'audit_log', 'clients', 'projects', 'work_shifts',
        'time_entries', 'time_corrections', 'company_settings', 'outbox_events',
        'consumed_events', 'dead_letter_events',
      ],
      [
        'ex_time_entries_no_active_overlap',
        'fk_refresh_tokens_user',
        'fk_time_entries_shift',
        'fk_time_entries_user',
        'fk_time_entries_project',
        'fk_time_entries_creator',
      ],
      ['ux_work_shifts_one_open_per_user'],
    ]);

    expect(rows[0]?.postgis_version).toBeTruthy();
    expect(rows[0]?.tables).toEqual([
      'audit_log', 'clients', 'company_settings', 'consumed_events', 'dead_letter_events',
      'outbox_events', 'projects', 'refresh_tokens', 'time_corrections', 'time_entries',
      'users', 'work_shifts',
    ]);
    expect(rows[0]?.organization_columns).toEqual(expect.arrayContaining([
      'users.organization_id',
      'projects.organization_id',
      'company_settings.organization_id',
    ]));
    expect(rows[0]?.constraints).toEqual([
      'ex_time_entries_no_active_overlap',
      'fk_refresh_tokens_user',
      'fk_time_entries_creator',
      'fk_time_entries_project',
      'fk_time_entries_shift',
      'fk_time_entries_user',
    ]);
    expect(rows[0]?.indexes).toEqual(['ux_work_shifts_one_open_per_user']);
  }, 15_000);

  it('accepts a second organization and still enforces the refresh-token user foreign key', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = await client.query<{ id: string }>(
        `INSERT INTO organizations (name) VALUES ('Second company') RETURNING id`,
      );
      await client.query(
        `INSERT INTO company_settings (organization_id, company_name) VALUES ($1, 'Second company')`,
        [created.rows[0]?.id],
      );
      await client.query('ROLLBACK');

      await client.query('BEGIN');
      await expect(client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        ['ffffffff-ffff-4fff-8fff-ffffffffffff', 'live-e2e-fk-probe', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'],
      )).rejects.toMatchObject({ code: '23503' });
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }, 15_000);
});
