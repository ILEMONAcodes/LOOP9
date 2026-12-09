import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { Worker } from 'bullmq';
import { TransactionService } from '../database/transaction.service.js';
import { ActivityLogService } from '../modules/activity/activity-log.service.js';
import { TimeGateway } from '../modules/time/time.gateway.js';
import { QueueService } from './queue.service.js';
import type { ConsumerJob } from './outbox.types.js';

@Injectable()
export class EventConsumerService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(EventConsumerService.name);
  private worker?: Worker<ConsumerJob>;

  constructor(
    private readonly transactions: TransactionService,
    private readonly queues: QueueService,
    private readonly timeGateway: TimeGateway,
    private readonly activity: ActivityLogService,
  ) {}

  onModuleInit(): void {
    this.worker = this.queues.worker<ConsumerJob>(
      'presence',
      async (job) => {
        this.logger.log(`Processing event ${job.data.event.event_id} (${job.data.event.event_type})`);
        await this.processPresence(job.data);
        this.logger.log(`Processed event ${job.data.event.event_id} (${job.data.event.event_type})`);
      },
      { concurrency: 8 },
    );
    this.worker.on('failed', (job, error) => {
      if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
      void this.recordDeadLetter(job.data, error).catch((recordError: unknown) => {
        this.logger.error(`Failed to record dead letter for ${job.data.event.event_id}: ${this.message(recordError)}`);
      });
    });
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.worker) await this.queues.closeWorker(this.worker);
  }

  private async processPresence(job: ConsumerJob): Promise<void> {
    const { consumer, event } = job;
    if (consumer !== 'presence-broadcaster') {
      throw new Error(`Unsupported presence consumer: ${consumer}`);
    }
    const userId = event.payload.userId;
    if (typeof userId !== 'string') {
      throw new Error(`Event ${event.event_id} does not contain a userId for presence recomputation`);
    }

    const presence = await this.transactions.executeTransaction(async (client) => {
      // This unique inbox row makes a redelivered event a no-op for this consumer.
      const inserted = await client.query(
        `INSERT INTO consumed_events (consumer, event_id)
         VALUES ($1, $2)
         ON CONFLICT (consumer, event_id) DO NOTHING
         RETURNING event_id`,
        [consumer, event.event_id],
      );
      if (!inserted.rowCount) {
        return undefined;
      }

      const result = await client.query(
        `SELECT u.id AS user_id, u.first_name, u.last_name,
                COALESCE(s.current_state, 'off_duty') AS state,
                COALESCE(e.is_verified_onsite, false) AS verified,
                CASE WHEN s.current_state = 'driving' THEN 'driving'
                  WHEN s.current_state = 'working' AND COALESCE(e.is_verified_onsite, false)
                    THEN 'on_site_verified'
                  WHEN s.current_state = 'working' THEN 'working'
                  WHEN s.current_state = 'break' THEN 'break'
                  ELSE 'off_duty' END AS radar_category,
                e.project_id, s.state_changed_at
         FROM users u
         LEFT JOIN work_shifts s ON s.user_id = u.id AND s.ended_at IS NULL
         LEFT JOIN time_entries e ON e.shift_id = s.id AND e.user_id = s.user_id
           AND e.status = 'active' AND e.ended_at IS NULL
         WHERE u.id = $1 AND u.status = 'active' AND u.deleted_at IS NULL`,
        [userId],
      );
      return result.rows[0] as Record<string, unknown> | undefined;
    });

    if (presence) this.timeGateway.publishPresence(presence);
  }

  private async recordDeadLetter(job: ConsumerJob, error: Error): Promise<void> {
    let inserted = false;
    await this.transactions.executeTransaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))`,
        [job.consumer, job.event.event_id],
      );
      const result = await client.query(
        `INSERT INTO dead_letter_events (consumer, event_id, event_type, error, attempts)
         SELECT $1, $2, $3, $4, $5
         WHERE NOT EXISTS (
           SELECT 1 FROM dead_letter_events WHERE consumer = $1 AND event_id = $2
         )`,
        [job.consumer, job.event.event_id, job.event.event_type, this.message(error).slice(0, 4_000), 5],
      );
      inserted = Boolean(result.rowCount);
    });
    // Only the first dead-lettered copy of an event shows up in the panel.
    if (inserted) {
      this.activity.error({
        code: 'EVENT_DEAD_LETTER',
        message: `Event ${job.event.event_type} exhausted its attempts and was dead-lettered: ${this.message(error).slice(0, 400)}`,
        stack: error.stack ?? null,
        context: {
          eventId: job.event.event_id,
          eventType: job.event.event_type,
          consumer: job.consumer,
        },
      });
    }
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
