import { resolve } from 'node:path';
import * as argon2 from 'argon2';
import { Pool } from 'pg';

// Check shell-provided production mode before loading env files or opening a DB connection.
if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to seed an owner account when NODE_ENV=production');
}

const { config } = await import('dotenv');
config({ path: resolve(process.cwd(), '../.env.local') });
config({ path: resolve(process.cwd(), '.env') });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required. Set it in backend/.env or the repository .env.local file.');
}
const databaseHost = new URL(connectionString).hostname.toLowerCase();
// Keep the local seed away from Neon unless a developer explicitly opts in.
if (databaseHost.endsWith('.neon.tech') && process.env.SEED_ALLOW_REMOTE_DATABASE !== 'true') {
  throw new Error(
    'Refusing to seed a remote Neon database by default. Use a local DATABASE_URL, or explicitly set SEED_ALLOW_REMOTE_DATABASE=true for a non-production Neon branch.',
  );
}

const email = (process.env.SEED_ADMIN_EMAIL ?? 'owner@localhost.test').trim().toLowerCase();
const password = process.env.SEED_ADMIN_PASSWORD ?? 'LocalDevOwner123!';
if (!email || !password) throw new Error('Seed email and password must not be empty');
if (password.length < 6) throw new Error('SEED_ADMIN_PASSWORD must be at least 6 characters');

const pool = new Pool({ connectionString, max: 1, application_name: 'counted-tech-owner-seed' });
const client = await pool.connect();
try {
  const home = await client.query<{ id: string }>(
    `SELECT id FROM organizations ORDER BY created_at ASC LIMIT 1`,
  );
  const organizationId = home.rows[0]?.id;
  if (!organizationId) {
    throw new Error('Run database migrations before seeding an owner. No organization exists.');
  }
  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId]);
  const existing = await client.query<{ id: string; status: string; deleted_at: Date | null }>(
    `SELECT id, status, deleted_at FROM users WHERE organization_id = $1 AND email = $2 LIMIT 1`,
    [organizationId, email],
  );
  if (existing.rows[0]) {
    await client.query('ROLLBACK');
    if (existing.rows[0].deleted_at) {
      throw new Error(`A deleted account already uses ${email}; restore or remove it before seeding.`);
    }
    console.log(`Owner seed skipped: ${email} already exists (status: ${existing.rows[0].status}); no credentials changed.`);
  } else {
    // Login verifies Argon2id hashes, so this seed must use the same format.
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, role, first_name, last_name, status, organization_id)
       VALUES ($1, $2, 'owner', 'Local', 'Owner', 'active', $3)
       ON CONFLICT (organization_id, email) WHERE email IS NOT NULL DO NOTHING
       RETURNING id`,
      [email, passwordHash, organizationId],
    );
    await client.query('COMMIT');
    if (inserted.rows[0]) {
      console.log(`Created development owner ${email} (${inserted.rows[0].id}).`);
      console.log('Use SEED_ADMIN_PASSWORD to set a different password; the password is not printed.');
    } else {
      console.log(`Owner seed skipped: ${email} was created concurrently; no credentials changed.`);
    }
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}
