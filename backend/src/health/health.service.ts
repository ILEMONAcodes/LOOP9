import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { DATABASE } from '../database/database.constants.js';

type AppDatabase = Record<string, never>;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Kysely<AppDatabase>,
  ) {}

  async checkDatabase() {
    try {
      const result = await sql<{ connected: number; postgis_version: string }>`
        select 1 as connected, postgis_version() as postgis_version
      `.execute(this.database);

      return {
        status: 'ok',
        dependencies: {
          postgres: result.rows[0]?.connected === 1 ? 'up' : 'down',
          postgis: result.rows[0]?.postgis_version ? 'up' : 'down',
        },
      };
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String(error.code)
          : 'UNKNOWN';
      this.logger.error(`Neon database readiness check failed (${code})`);
      throw new ServiceUnavailableException({
        status: 'error',
        dependencies: { postgres: 'down' },
      });
    }
  }
}
