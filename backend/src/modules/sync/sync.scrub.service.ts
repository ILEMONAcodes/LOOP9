import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import { TransactionService } from '../../database/transaction.service.js';

/**
 * Daily `sync-scrub` cron job (ARCHITECTURE.md §3/§12, DDS §6/§16): scrubs
 * `sync_ledger.payload` 30 days after processing while keeping `op_id` for at
 * least a year. The status, error code and result stay observable.
 */
@Injectable()
export class SyncScrubService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SyncScrubService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly config: ConfigService,
    private readonly transactions: TransactionService,
  ) {}

  onModuleInit(): void {
    // Tests and one-off workers can disable the loop with SYNC_SCRUB_INTERVAL_SECONDS=0.
    const intervalSeconds = Number(
      this.config.get<string>('SYNC_SCRUB_INTERVAL_SECONDS') ?? 86_400,
    );
    if (Number.isFinite(intervalSeconds) && intervalSeconds > 0) {
      this.timer = setInterval(() => {
        void this.runScrubSafely();
      }, intervalSeconds * 1_000);
      this.timer.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runScrub(): Promise<number> {
    const counts = await this.transactions.forEachOrganization(async () => {
      const { rows } = await this.pool.query(
        `SELECT COALESCE(
           (SELECT (settings->>'sync_scrub_after_days')::int
            FROM company_settings WHERE ${organizationPredicate()}), 30) AS scrub_after_days`,
      );
      const scrubAfterDays =
        typeof rows[0]?.scrub_after_days === 'number' && rows[0].scrub_after_days > 0
          ? rows[0].scrub_after_days
          : 30;

      const { rowCount } = await this.pool.query(
        `UPDATE sync_ledger
         SET payload = NULL
         WHERE payload IS NOT NULL
           AND processed_at IS NOT NULL
           AND processed_at < now() - ($1::text || ' days')::interval`,
        [String(scrubAfterDays)],
      );
      return rowCount ?? 0;
    });
    const scrubbed = counts.reduce((sum, count) => sum + count, 0);
    if (scrubbed > 0) {
      this.logger.log(`Scrubbed payloads of ${scrubbed} sync ledger row(s)`);
    }
    return scrubbed;
  }

  private async runScrubSafely(): Promise<void> {
    try {
      await this.runScrub();
    } catch (error) {
      this.logger.error(
        `sync-scrub failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
