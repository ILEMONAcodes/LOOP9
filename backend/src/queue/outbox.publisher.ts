import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { TransactionService } from '../database/transaction.service.js';
import { ActivityLogService } from '../modules/activity/activity-log.service.js';
import { QueueService } from './queue.service.js';
import { EVENT_SUBSCRIPTIONS, type DomainEventEnvelope, type OutboxRecord } from './outbox.types.js';

type PublishResult =
  | { published: false; retry: false }
  | { published: true; retry: true; record: OutboxRecord; error: unknown }
  | {
      published: true;
      retry: false;
      record: OutboxRecord;
      subscriptions: (typeof EVENT_SUBSCRIPTIONS)[number][];
    };

@Injectable()
export class OutboxPublisher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly shutdownController = new AbortController();
  private running = false;
  private loop?: Promise<void>;

  constructor(
    private readonly transactions: TransactionService,
    private readonly queues: QueueService,
    private readonly activity: ActivityLogService,
  ) {}

  onApplicationBootstrap(): void {
    this.running = true;
    this.loop = this.run();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.shutdownController.abort();
    await this.loop;
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        const published = await this.publishOne();
        if (!published) await this.delay(1_000);
      } catch (error) {
        this.logger.error(`Outbox poll failed: ${this.errorMessage(error)}`);
        this.activity.error({
          code: 'OUTBOX_POLL_FAILED',
          message: `Outbox poll failed: ${this.errorMessage(error)}`,
          stack: error instanceof Error ? error.stack ?? null : null,
          context: { component: 'outbox.publisher' },
        });
        await this.delay(5_000);
      }
    }
  }

  private async publishOne(): Promise<boolean> {
    const result: PublishResult = await this.transactions.executeTransaction(async (client): Promise<PublishResult> => {
      const result = await client.query<OutboxRecord>(
        `SELECT id, event_type, event_version, occurred_at, aggregate_type, aggregate_id,
                aggregate_seq, actor_id, actor_role, source, correlation_id, causation_id, payload,
                publish_attempts
         FROM outbox_events
         WHERE processed_at IS NULL
         ORDER BY created_at, id
         -- Other publisher instances skip rows already claimed by this transaction.
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
      );
      const record = result.rows[0];
      if (!record) {
        return { published: false, retry: false };
      }

      const event = this.toEnvelope(record);
      const subscriptions = EVENT_SUBSCRIPTIONS.filter((subscription) => subscription.eventType === record.event_type);
      // Redis and Postgres cannot commit together; retries may redeliver, so job IDs and consumer inboxes dedupe.
      let enqueueError: unknown;
      try {
        for (const subscription of subscriptions) {
          await this.queues.queue(subscription.queue).add(
            subscription.consumer,
            { consumer: subscription.consumer, event },
            // BullMQ custom ids cannot contain ':' (and '-' never appears in a
            // consumer name next to the id ambiguity — the uuid is final).
            { jobId: `${subscription.consumer}-${record.id}` },
          );
        }
      } catch (error) {
        enqueueError = error;
      }

      if (enqueueError) {
        await client.query(
          `UPDATE outbox_events
           SET publish_attempts = publish_attempts + 1, last_error = $2
           WHERE id = $1`,
          [record.id, this.errorMessage(enqueueError).slice(0, 2_000)],
        );
        return { published: true, retry: true, record, error: enqueueError };
      }

      await client.query(
        `UPDATE outbox_events
         SET processed_at = now(), published_at = now(), last_error = NULL
         WHERE id = $1 AND processed_at IS NULL`,
        [record.id],
      );
      return { published: true, retry: false, record, subscriptions };
    });

    if (!result.published) return false;
    if (result.retry) {
      const message = `Could not enqueue outbox event ${result.record.id}: ${this.errorMessage(result.error)}`;
      this.logger.error(message);
      // After publish_attempts exceeds the BullMQ attempts, the event would
      // never publish — surface it immediately in the admin activity view.
      this.activity.error({
        code: 'OUTBOX_ENQUEUE_FAILED',
        message,
        stack: result.error instanceof Error ? result.error.stack ?? null : null,
        context: {
          eventId: result.record.id,
          eventType: result.record.event_type,
          publishAttempts: (result.record.publish_attempts ?? 0) + 1,
        },
      });
      await this.delay(5_000);
      return true;
    }
    const targets = result.subscriptions.map(({ consumer, queue }) => `${consumer}/${queue}`).join(', ');
    this.logger.log(
      result.subscriptions.length
        ? `Published outbox event ${result.record.id} (${result.record.event_type}) to ${targets}`
        : `Marked unsubscribed outbox event ${result.record.id} (${result.record.event_type}) processed`,
    );
    return true;
  }

  private toEnvelope(row: OutboxRecord): DomainEventEnvelope {
    return {
      event_id: row.id,
      event_type: row.event_type,
      event_version: row.event_version,
      occurred_at: row.occurred_at.toISOString(),
      aggregate: {
        type: row.aggregate_type,
        id: row.aggregate_id,
        seq: row.aggregate_seq === null ? null : Number(row.aggregate_seq),
      },
      actor: { id: row.actor_id, role: row.actor_role, source: row.source },
      correlation_id: row.correlation_id,
      causation_id: row.causation_id,
      payload: row.payload,
    };
  }

  private async delay(ms: number): Promise<void> {
    const { signal } = this.shutdownController;
    if (signal.aborted) return;

    await new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      signal.addEventListener('abort', finish, { once: true });
    });
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
