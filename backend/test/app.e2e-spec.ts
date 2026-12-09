import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test, TestingModule } from '@nestjs/testing';
import { Kysely, sql } from 'kysely';
import { DATABASE, DATABASE_POOL } from '../src/database/database.constants.js';
import { EventConsumerService } from '../src/queue/event-consumer.service.js';
import { OutboxPublisher } from '../src/queue/outbox.publisher.js';
import { QueueService } from '../src/queue/queue.service.js';

type TestDatabase = Record<string, never>;

const mockQueryResult = {
  rows: [{ connected: 1, postgis_version: 'mock-postgis' }],
};

const mockExecutor = {
  withPlugins: () => mockExecutor,
  transformQuery: (node: unknown) => node,
  compileQuery: () => ({}),
  executeQuery: async () => mockQueryResult,
};

const mockDatabase = {
  getExecutor: () => mockExecutor,
} as unknown as Kysely<TestDatabase>;

const TEST_JWT_ACCESS_SECRET = 'app-e2e-only-secret-with-at-least-32-characters';

describe('Application E2E', () => {
  let app: NestFastifyApplication;
  let previousJwtAccessSecret: string | undefined;

  beforeAll(async () => {
    // AppModule's ConfigModule reads process.env when the module is imported.
    // Give the application test a local-only key instead of depending on a
    // developer or CI environment secret.
    previousJwtAccessSecret = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = TEST_JWT_ACCESS_SECRET;
    const { AppModule } = await import('../src/app.module.js');

    let testingModule = Test.createTestingModule({
      imports: [AppModule],
    });

    if (!process.env.TEST_DATABASE_URL) {
      // Without a test URL, keep HTTP checks offline and deterministic.
      testingModule = testingModule
        .overrideProvider(DATABASE_POOL)
        .useValue({ end: async () => undefined })
        .overrideProvider(DATABASE)
        .useValue(mockDatabase);
    }

    const moduleFixture: TestingModule = await testingModule
      .overrideProvider(QueueService)
      .useValue({
        queue: () => ({ add: async () => undefined }),
        worker: () => ({ on: () => undefined, close: async () => undefined }),
        closeWorker: async () => undefined,
      })
      .overrideProvider(OutboxPublisher)
      .useValue({ stop: async () => undefined })
      .overrideProvider(EventConsumerService)
      .useValue({})
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.setGlobalPrefix('api/v1', {
      exclude: [
        { path: 'health/live', method: RequestMethod.GET },
        { path: 'health/ready', method: RequestMethod.GET },
      ],
    });

    await app.init();
  }, 15_000);

  afterAll(async () => {
    try {
      if (app) {
        // The infrastructure providers are stubs, so app shutdown has no external clients to drain.
        await app.get(OutboxPublisher).stop();
        await app.close();
      }
    } finally {
      if (previousJwtAccessSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
      else process.env.JWT_ACCESS_SECRET = previousJwtAccessSecret;
    }
  }, 2_000);

  it('serves the API root under the global prefix', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('Hello World!');
  });

  it('reports PostgreSQL and PostGIS readiness', async () => {
    // The readiness route is intentionally excluded from the /api/v1 prefix in main.ts.
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);

    expect(response.json()).toMatchObject({
      status: 'ok',
      dependencies: { postgres: 'up', postgis: 'up' },
    });
  });

  it('rejects malformed login input through the global validation pipe', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'not-an-email', password: '' },
    });
    expect(response.statusCode).toBe(400);

    expect(response.json().message).toEqual(
      expect.arrayContaining([
        expect.stringContaining('email'),
        expect.stringContaining('password'),
      ]),
    );
  });

  it('executes a Kysely query against the local database stub', async () => {
    const result = await sql<{ connected: number }>`select 1 as connected`.execute(mockDatabase);

    expect(Number(result.rows[0]?.connected)).toBe(1);
  });
});
