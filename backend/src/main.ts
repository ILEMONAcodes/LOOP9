import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { runner } from 'node-pg-migrate';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppModule } from './app.module.js';
import { RedisIoAdapter } from './modules/time/redis-io.adapter.js';

async function runMigrations() {
  const pooledUrl = process.env.DATABASE_URL;
  if (!pooledUrl) throw new Error('DATABASE_URL is required to run database migrations');
  // Advisory locks are session-scoped and break behind a transaction-mode pooler (e.g. Neon
  // "-pooler" hosts): the lock can stay held on a recycled backend. Migrate over a direct connection.
  const databaseUrl = process.env.DATABASE_URL_UNPOOLED ?? pooledUrl.replace('-pooler.', '.');

  // Overlapping deploys/restarts can briefly hold the advisory lock; wait and retry
  // instead of crashing the instance.
  const maxAttempts = 10;
  for (let attempt = 1; ; attempt++) {
    try {
      await runner({
        databaseUrl,
        dir: resolve(dirname(fileURLToPath(import.meta.url)), '../migrations'),
        direction: 'up',
        migrationsTable: 'pgmigrations',
        // Existing deployments may have applied migrations in branch/deploy order.
        // Each migration is still tracked individually and the advisory lock remains enabled.
        checkOrder: false,
        singleTransaction: true,
        verbose: false,
      });
      return;
    } catch (err) {
      const locked = err instanceof Error && err.message.includes('Another migration is already running');
      if (!locked || attempt >= maxAttempts) throw err;
      console.warn(`Migration lock busy (attempt ${attempt}/${maxAttempts}); retrying in 5s`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function bootstrap() {
  await runMigrations();
  const app = await NestFactory.create(AppModule);
  const corsOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : '*',
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization'],
    exposedHeaders: ['content-type'],
    credentials: false,
  });
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error('REDIS_URL is required to start the Socket.IO Redis adapter');
  app.useWebSocketAdapter(new RedisIoAdapter(app, redisUrl));
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ],
  });
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
