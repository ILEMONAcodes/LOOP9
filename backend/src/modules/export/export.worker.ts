import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Worker } from 'bullmq';
import { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { QueueService } from '../../queue/queue.service.js';
import type { ConsumerJob } from '../../queue/outbox.types.js';
import { ExportService } from './export.service.js';

/**
 * Export worker (Arch §12): consumes `export.requested`, 3 attempts with 1 min
 * exponential backoff [Arch §4.5]. Database effects (job status, export_files,
 * audit, outbox) commit inside `ExportService.process`; queue retries redrive.
 */
@Injectable()
export class ExportWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExportWorker.name);
  private worker?: Worker<ConsumerJob>;

  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly queues: QueueService,
    private readonly exports: ExportService,
  ) {}

  onModuleInit(): void {
    this.worker = this.queues.worker<ConsumerJob>(
      'export',
      async (job) => {
        await this.handle(job.data);
      },
      { concurrency: 2, limiter: { max: 10, duration: 60_000 } },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.error(
        `Export attempt ${job?.attemptsMade ?? '?'}/${job?.opts.attempts ?? '?'} failed: ${error.message}`,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) await this.queues.closeWorker(this.worker);
  }

  private async handle(data: ConsumerJob): Promise<void> {
    const { consumer, event } = data;
    if (consumer !== 'export-worker' || event.event_type !== 'export.requested') {
      throw new Error(`Unsupported export consumer/event: ${consumer}/${event.event_type}`);
    }
    const payloadJobId = (event.payload as { jobId?: unknown }).jobId;
    const jobId = typeof payloadJobId === 'string' ? payloadJobId : '';
    if (!jobId) throw new Error(`Event ${event.event_id} does not reference a jobId`);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO consumed_events (consumer, event_id)
         VALUES ($1, $2)
         ON CONFLICT (consumer, event_id) DO NOTHING
         RETURNING event_id`,
        [consumer, event.event_id],
      );
      await client.query('COMMIT');
      if (!inserted.rowCount) return; // redelivery — ack without effect
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
      throw error;
    }
    client.release();

    await this.exports.process(jobId);
  }
}
