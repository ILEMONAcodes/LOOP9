import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { TransactionService } from '../../database/transaction.service.js';
import { GeofenceService } from './geofence.service.js';

/**
 * Daily `geo-purge` cron job (ARCHITECTURE.md §3/§12, DDS §16): nulls raw
 * coordinates older than the configured retention, keeping outcome, distance
 * and radius. Retention default is 90 days (PRD A6), configurable through
 * company_settings.settings.geofence.retainedCoordinateDays.
 */
@Injectable()
export class GeoPurgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GeoPurgeService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly geofence: GeofenceService,
    private readonly config: ConfigService,
    private readonly transactions: TransactionService,
  ) {}

  onModuleInit(): void {
    // Tests and one-off workers can disable the loop with GEO_PURGE_INTERVAL_SECONDS=0.
    const intervalSeconds = Number(
      this.config.get<string>('GEO_PURGE_INTERVAL_SECONDS') ?? 86_400,
    );
    if (Number.isFinite(intervalSeconds) && intervalSeconds > 0) {
      this.timer = setInterval(() => {
        void this.runPurgeSafely();
      }, intervalSeconds * 1_000);
      this.timer.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runPurge(): Promise<number> {
    const counts = await this.transactions.forEachOrganization(async () => {
      const { retainedCoordinateDays } = await this.geofence.loadThresholds();
      const { rowCount } = await this.pool.query(
        `UPDATE geofence_verifications
         SET submitted_location = NULL, location_purged_at = now()
         WHERE submitted_location IS NOT NULL
           AND created_at < now() - ($1::text || ' days')::interval`,
        [String(retainedCoordinateDays)],
      );
      return rowCount ?? 0;
    });
    const purged = counts.reduce((sum, count) => sum + count, 0);
    if (purged > 0) {
      this.logger.log(`Purged raw coordinates from ${purged} geofence verification(s)`);
    }
    return purged;
  }

  private async runPurgeSafely(): Promise<void> {
    try {
      await this.runPurge();
    } catch (error) {
      this.logger.error(
        `geo-purge failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
