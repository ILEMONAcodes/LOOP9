import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import type { Worker } from 'bullmq';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../../../database/database.constants.js';
import { QueueService } from '../../../queue/queue.service.js';
import type { ConsumerJob } from '../../../queue/outbox.types.js';
import { EXPO_CLIENT_TOKEN, type IExpoClient } from '../services/expo-client.provider.js';

interface DeliveryCandidate {
  id: string;
  notification_id: string;
  device_id: string;
  attempts: number;
  title: string;
  body: string;
  data: Record<string, unknown>;
  expo_push_token: string;
  platform: string;
  user_id: string;
}

@Injectable()
export class PushDispatcherWorker implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PushDispatcherWorker.name);
  private worker?: Worker<ConsumerJob>;
  private sweeperTimer?: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly queues: QueueService,
    @Inject(EXPO_CLIENT_TOKEN) private readonly expoClient: IExpoClient,
  ) {}

  onModuleInit(): void {
    // Process push dispatcher jobs from BullMQ
    this.worker = this.queues.worker<ConsumerJob>(
      'notifications',
      async (job) => {
        if (job.data.consumer === 'push-dispatcher') {
          await this.dispatchPendingDeliveries();
        }
      },
      { concurrency: 4 },
    );

    // Sweeper every 60 seconds to recover stale queued deliveries and check receipts
    this.sweeperTimer = setInterval(() => {
      void this.dispatchPendingDeliveries().catch((err: unknown) => {
        this.logger.error(`Error in dispatch sweep: ${err instanceof Error ? err.message : String(err)}`);
      });
      void this.checkSubmittedReceipts().catch((err: unknown) => {
        this.logger.error(`Error in receipt check: ${err instanceof Error ? err.message : String(err)}`);
      });
    }, 60_000);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.sweeperTimer) clearInterval(this.sweeperTimer);
    if (this.worker) await this.queues.closeWorker(this.worker);
  }

  async dispatchPendingDeliveries(): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<DeliveryCandidate>(
        `SELECT pd.id, pd.notification_id, pd.device_id, pd.attempts,
                n.title, n.body, n.data,
                ud.expo_push_token, ud.platform, ud.user_id
         FROM push_deliveries pd
         JOIN notifications n ON n.id = pd.notification_id
         JOIN user_devices ud ON ud.id = pd.device_id
         WHERE pd.status IN ('queued', 'ticket_error')
           AND ud.is_active = true
           AND (pd.next_retry_at IS NULL OR pd.next_retry_at <= now())
           AND pd.attempts < 5
         ORDER BY pd.created_at
         LIMIT 100
         FOR UPDATE OF pd SKIP LOCKED`,
      );

      if (rows.length === 0) {
        await client.query('COMMIT');
        return 0;
      }

      // Filter out invalid tokens immediately
      const validCandidates: DeliveryCandidate[] = [];
      for (const row of rows) {
        if (!this.expoClient.isExpoPushToken(row.expo_push_token)) {
          await client.query(
            `UPDATE push_deliveries
             SET status = 'device_invalid', error_code = 'INVALID_TOKEN', updated_at = now()
             WHERE id = $1`,
            [row.id],
          );
          await client.query(
            `UPDATE user_devices
             SET is_active = false, invalidated_reason = 'invalid_push_token'
             WHERE id = $1`,
            [row.device_id],
          );
        } else {
          validCandidates.push(row);
        }
      }

      await client.query('COMMIT');

      if (validCandidates.length === 0) return 0;

      // Group into messages
      const messages = validCandidates.map((c) => ({
        to: c.expo_push_token,
        sound: 'default' as const,
        title: c.title,
        body: c.body,
        data: c.data,
      }));

      const chunks = this.expoClient.chunkPushNotifications(messages);
      let candidateIndex = 0;

      for (const chunk of chunks) {
        try {
          const tickets = await this.expoClient.sendPushNotificationsAsync(chunk);

          for (let i = 0; i < tickets.length; i++) {
            const ticket = tickets[i];
            const candidate = validCandidates[candidateIndex + i];

            if (ticket.status === 'ok') {
              await this.pool.query(
                `UPDATE push_deliveries
                 SET status = 'submitted',
                     expo_ticket_id = $2,
                     submitted_at = now(),
                     updated_at = now(),
                     error_code = NULL
                 WHERE id = $1`,
                [candidate.id, ticket.id],
              );
            } else {
              const errorCode = ticket.details?.error ?? ticket.message;

              if (errorCode === 'DeviceNotRegistered') {
                await this.pool.query(
                  `UPDATE push_deliveries
                   SET status = 'device_invalid',
                       error_code = 'DeviceNotRegistered',
                       updated_at = now()
                   WHERE id = $1`,
                  [candidate.id],
                );
                await this.pool.query(
                  `UPDATE user_devices
                   SET is_active = false,
                       invalidated_reason = 'DeviceNotRegistered'
                   WHERE id = $1`,
                  [candidate.device_id],
                );
              } else {
                // Transient error: exponential backoff retry (30s * 2^attempts)
                const nextAttempts = candidate.attempts + 1;
                const delayMs = 30_000 * Math.pow(2, candidate.attempts);
                const nextRetry = new Date(Date.now() + delayMs);

                await this.pool.query(
                  `UPDATE push_deliveries
                   SET status = 'ticket_error',
                       attempts = $2,
                       error_code = $3,
                       next_retry_at = $4,
                       updated_at = now()
                   WHERE id = $1`,
                  [candidate.id, nextAttempts, errorCode, nextRetry],
                );
              }
            }
          }
        } catch (error) {
          this.logger.error(`Failed to send push chunk: ${error instanceof Error ? error.message : String(error)}`);
          for (let i = 0; i < chunk.length; i++) {
            const candidate = validCandidates[candidateIndex + i];
            const nextAttempts = candidate.attempts + 1;
            const nextRetry = new Date(Date.now() + 30_000 * Math.pow(2, candidate.attempts));

            await this.pool.query(
              `UPDATE push_deliveries
               SET status = 'ticket_error',
                   attempts = $2,
                   error_code = 'NETWORK_ERROR',
                   next_retry_at = $3,
                   updated_at = now()
               WHERE id = $1`,
              [candidate.id, nextAttempts, nextRetry],
            );
          }
        }
        candidateIndex += chunk.length;
      }

      return validCandidates.length;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async checkSubmittedReceipts(ageThresholdMinutes = 15): Promise<number> {
    const { rows } = await this.pool.query<{
      id: string;
      device_id: string;
      expo_ticket_id: string;
    }>(
      `SELECT pd.id, pd.device_id, pd.expo_ticket_id
       FROM push_deliveries pd
       WHERE pd.status = 'submitted'
         AND pd.expo_ticket_id IS NOT NULL
         AND pd.receipt_checked_at IS NULL
         AND pd.submitted_at <= now() - ($1 || ' minutes')::interval
       LIMIT 300`,
      [ageThresholdMinutes],
    );

    if (rows.length === 0) return 0;

    const ticketMap = new Map(rows.map((r) => [r.expo_ticket_id, r]));
    const ticketIds = Array.from(ticketMap.keys());
    const chunks = this.expoClient.chunkPushNotificationReceiptIds(ticketIds);

    for (const chunk of chunks) {
      try {
        const receipts = await this.expoClient.getPushNotificationReceiptsAsync(chunk);

        for (const [ticketId, receipt] of Object.entries(receipts)) {
          const item = ticketMap.get(ticketId);
          if (!item) continue;

          if (receipt.status === 'ok') {
            await this.pool.query(
              `UPDATE push_deliveries
               SET status = 'receipt_ok', receipt_checked_at = now(), updated_at = now()
               WHERE id = $1`,
              [item.id],
            );
          } else {
            const errorCode = receipt.details?.error ?? receipt.message;

            if (errorCode === 'DeviceNotRegistered') {
              await this.pool.query(
                `UPDATE push_deliveries
                 SET status = 'device_invalid', error_code = 'DeviceNotRegistered', receipt_checked_at = now(), updated_at = now()
                 WHERE id = $1`,
                [item.id],
              );
              await this.pool.query(
                `UPDATE user_devices
                 SET is_active = false, invalidated_reason = 'DeviceNotRegistered'
                 WHERE id = $1`,
                [item.device_id],
              );
            } else {
              await this.pool.query(
                `UPDATE push_deliveries
                 SET status = 'receipt_error', error_code = $2, receipt_checked_at = now(), updated_at = now()
                 WHERE id = $1`,
                [item.id, errorCode],
              );
            }
          }
        }
      } catch (receiptError) {
        this.logger.error(`Failed to check push receipts: ${receiptError instanceof Error ? receiptError.message : String(receiptError)}`);
      }
    }

    return rows.length;
  }
}
