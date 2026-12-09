import {
  Global,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { RequestContextStorage } from '../common/context/request-context.storage.js';
import { DATABASE, DATABASE_POOL } from './database.constants.js';
import { bindPoolToRequestOrganization } from './tenant-scope.js';
import { TransactionService } from './transaction.service.js';

type AppDatabase = Record<string, never>;

@Injectable()
class DatabaseLifecycle implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: DATABASE_POOL,
      inject: [ConfigService, RequestContextStorage],
      useFactory: (config: ConfigService, contexts: RequestContextStorage): Pool => {
        const connectionString = config.get<string>('DATABASE_URL');
        if (!connectionString) {
          throw new Error('DATABASE_URL is required to start the API');
        }

        const pool = new Pool({
          connectionString,
          max: Number(config.get<string>('PG_POOL_MAX') ?? 10),
          connectionTimeoutMillis: 15_000,
          idleTimeoutMillis: 30_000,
          application_name: 'counted-tech-api',
        });
        // Prevent asynchronous errors on idle pooled clients from becoming
        // unhandled EventEmitter errors and taking down the API process.
        pool.on('error', (error) => {
          console.error('[database] idle pool client error', error);
        });
        return bindPoolToRequestOrganization(pool, contexts);
      },
    },
    {
      provide: DATABASE,
      inject: [DATABASE_POOL],
      useFactory: (pool: Pool): Kysely<AppDatabase> =>
        new Kysely<AppDatabase>({
          dialect: new PostgresDialect({ pool }),
        }),
    },
    RequestContextStorage,
    TransactionService,
    DatabaseLifecycle,
  ],
  exports: [DATABASE, DATABASE_POOL, RequestContextStorage, TransactionService],
})
export class DatabaseModule {}
