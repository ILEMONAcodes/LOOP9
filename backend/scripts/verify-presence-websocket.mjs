import { randomUUID } from 'node:crypto';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { Redis } from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';
import { io as createClient } from 'socket.io-client';
import { Server } from 'socket.io';

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const jwtSecret = process.env.JWT_ACCESS_SECRET;
const serverUrl = process.env.WEBSOCKET_URL ?? 'http://127.0.0.1:3000';

if (!databaseUrl || !redisUrl || !jwtSecret) {
  throw new Error('DATABASE_URL, REDIS_URL, and JWT_ACCESS_SECRET are required (load ../.env.local).');
}

const pool = new Pool({ connectionString: databaseUrl, max: 1 });
const publisher = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
const subscriber = publisher.duplicate();
const sidecar = new Server({ serveClient: false });
let client;

try {
  const clientDb = await pool.connect();
  let userResult;
  try {
    await clientDb.query('BEGIN');
    await clientDb.query(`SELECT set_config('app.tenant_scope', 'all', true)`);
    userResult = await clientDb.query(
      `SELECT id, role, organization_id FROM users
       WHERE role IN ('owner', 'manager') AND status = 'active' AND deleted_at IS NULL
       ORDER BY created_at LIMIT 1`,
    );
    await clientDb.query('COMMIT');
  } finally {
    clientDb.release();
  }
  const user = userResult.rows[0];
  if (!user) throw new Error('No active owner or manager exists to authenticate the presence socket.');

  await Promise.all([publisher.ping(), subscriber.ping()]);
  sidecar.adapter(createAdapter(publisher, subscriber));
  sidecar.listen(0);

  const token = jwt.sign(
    { sub: user.id, role: user.role, sid: randomUUID(), org: user.organization_id },
    jwtSecret,
    { algorithm: 'HS256', expiresIn: 60 },
  );
  client = createClient(`${serverUrl}/presence`, {
    auth: { token },
    transports: ['websocket'],
    timeout: 5_000,
    reconnection: false,
  });

  await new Promise((resolve, reject) => {
    client.once('connect', resolve);
    client.once('connect_error', reject);
  });
  console.log('socket_connected=true namespace=/presence');

  // Allow the server's async connection handler to finish joining the manager room.
  await new Promise((resolve) => setTimeout(resolve, 300));
  const marker = randomUUID();
  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for presence:update')), 5_000);
    client.once('presence:update', (payload) => {
      clearTimeout(timer);
      if (payload?.smoke_test_id !== marker) {
        reject(new Error('Received presence:update with an unexpected test marker'));
        return;
      }
      resolve(payload);
    });
  });

  // Emit from a second Socket.IO server process-equivalent. Delivery requires the Redis adapter.
  sidecar.of('/presence').to('managers').emit('presence:update', {
    smoke_test_id: marker,
    source: 'redis-adapter-verification',
  });
  const payload = await received;
  console.log(`redis_adapter_cross_instance_delivery=true marker=${payload.smoke_test_id}`);
} catch (error) {
  console.error(`websocket_verification_failed=${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  client?.disconnect();
  await sidecar.close();
  await Promise.all([publisher.quit(), subscriber.quit()]);
  await pool.end();
}
