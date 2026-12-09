import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import type { Worker } from 'bullmq';
import type { PoolClient } from 'pg';
import { TransactionService } from '../../../database/transaction.service.js';
import { QueueService } from '../../../queue/queue.service.js';
import type { ConsumerJob, DomainEventEnvelope } from '../../../queue/outbox.types.js';
import { DevicesService } from '../services/devices.service.js';
import { NotificationTemplatesService } from '../services/notification-templates.service.js';
import { NotificationsService } from '../services/notifications.service.js';

@Injectable()
export class NotificationPolicyConsumer implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationPolicyConsumer.name);
  private worker?: Worker<ConsumerJob>;

  constructor(
    private readonly transactions: TransactionService,
    private readonly queues: QueueService,
    private readonly notificationsService: NotificationsService,
    private readonly devicesService: DevicesService,
    private readonly templates: NotificationTemplatesService,
  ) {}

  onModuleInit(): void {
    this.worker = this.queues.worker<ConsumerJob>(
      'notifications',
      async (job) => {
        if (job.data.consumer === 'notification-policy') {
          await this.processEvent(job.data.event);
        }
      },
      { concurrency: 8 },
    );

    this.worker.on('failed', (job, error) => {
      if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
      void this.recordDeadLetter(job.data, error).catch((recordError: unknown) => {
        this.logger.error(`Failed to record dead letter: ${recordError instanceof Error ? recordError.message : String(recordError)}`);
      });
    });
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.worker) await this.queues.closeWorker(this.worker);
  }

  async processEvent(event: DomainEventEnvelope): Promise<void> {
    const consumerName = 'notification-policy';

    await this.transactions.executeTransaction(async (client) => {
      // 1. Inbox deduplication using consumed_events table (AC-V2)
      const inserted = await client.query(
        `INSERT INTO consumed_events (consumer, event_id)
         VALUES ($1, $2)
         ON CONFLICT (consumer, event_id) DO NOTHING
         RETURNING event_id`,
        [consumerName, event.event_id],
      );

      if (!inserted.rowCount) {
        this.logger.log(`Skipping already-consumed event ${event.event_id} for ${consumerName}`);
        return;
      }

      // 2. Dispatch policy based on event_type
      await this.handlePolicy(client, event);
    });
  }

  private async handlePolicy(client: PoolClient, event: DomainEventEnvelope): Promise<void> {
    const { event_type, payload, aggregate } = event;

    if (event_type === 'employee.deactivated') {
      const targetUserId = (payload.userId as string) ?? aggregate.id;
      if (targetUserId) {
        await this.devicesService.deactivateUserDevices(client, targetUserId, 'employee.deactivated');
      }
      return;
    }

    // Determine recipients and dedupe keys per Architecture §8.4
    const targets = await this.resolveTargets(client, event);

    for (const target of targets) {
      const template = this.templates.render(event_type, target.locale, payload);
      const notificationData: Record<string, unknown> = {
        correlationId: event.correlation_id,
        eventId: event.event_id,
        aggregateType: aggregate.type,
        aggregateId: aggregate.id,
      };

      // Chat pushes need enough information for the client to open the
      // conversation that received the message. Keep the message body out of
      // the event/notification data; the client can fetch it from chat history.
      if (event_type === 'chat.message.created') {
        notificationData.roomId = payload.roomId ?? aggregate.id;
        notificationData.messageId = payload.messageId ?? aggregate.id;
        notificationData.seq = payload.seq ?? aggregate.seq;
      }

      await this.notificationsService.createNotification(client, {
        userId: target.userId,
        type: event_type,
        title: template.title,
        body: template.body,
        data: notificationData,
        dedupeKey: target.dedupeKey,
      });
    }
  }

  private async resolveTargets(
    client: PoolClient,
    event: DomainEventEnvelope,
  ): Promise<Array<{ userId: string; locale: string; dedupeKey: string }>> {
    const { event_type, payload, aggregate } = event;
    const aggId = aggregate.id;

    switch (event_type) {
      case 'leave.requested': {
        const managers = await this.getActiveManagers(client);
        const leaveId = (payload.leaveRequestId as string) ?? aggId;
        return managers.map((m) => ({
          userId: m.id,
          locale: m.locale,
          dedupeKey: `leave:${leaveId}:requested`,
        }));
      }

      case 'leave.approved':
      case 'leave.rejected': {
        const userId = (payload.userId as string) ?? (payload.requesterId as string);
        if (!userId) return [];
        const user = await this.getUser(client, userId);
        if (!user) return [];
        const decision = event_type.split('.')[1];
        const leaveId = (payload.leaveRequestId as string) ?? aggId;
        return [{
          userId: user.id,
          locale: user.locale,
          dedupeKey: `leave:${leaveId}:${decision}`,
        }];
      }

      case 'task.assigned': {
        const assigneeId = (payload.assigneeId as string) ?? (payload.userId as string);
        if (!assigneeId) return [];
        const user = await this.getUser(client, assigneeId);
        if (!user) return [];
        const taskId = (payload.taskId as string) ?? aggId;
        return [{
          userId: user.id,
          locale: user.locale,
          dedupeKey: `task:${taskId}:assigned:${assigneeId}`,
        }];
      }

      case 'task.status.changed': {
        const assigneeId = payload.assigneeId as string | undefined;
        const version = aggregate.seq ?? 1;
        const taskId = (payload.taskId as string) ?? aggId;
        const status = (payload.status as string) ?? 'updated';
        const dedupeKey = `task:${taskId}:status:${status}:${version}`;

        const targets: Array<{ userId: string; locale: string; dedupeKey: string }> = [];
        if (assigneeId) {
          const user = await this.getUser(client, assigneeId);
          if (user) targets.push({ userId: user.id, locale: user.locale, dedupeKey });
        }
        return targets;
      }

      case 'chat.message.created': {
        const roomId = (payload.roomId as string) ?? aggId;
        const seq = String(payload.seq ?? 1);
        const senderId = payload.senderId as string | undefined;

        // Offline members: chat members excluding sender
        const { rows } = await client.query<{ id: string; locale: string }>(
          `SELECT u.id, COALESCE(u.locale, 'de') AS locale
           FROM chat_members cm
           JOIN users u ON u.id = cm.user_id
           WHERE cm.room_id = $1 AND cm.left_at IS NULL AND u.status = 'active'
             AND ($2::uuid IS NULL OR u.id <> $2)`,
          [roomId, senderId ?? null],
        );

        return rows.map((r) => ({
          userId: r.id,
          locale: r.locale,
          dedupeKey: `chat:${roomId}:${seq}`,
        }));
      }

      case 'time.entry.corrected': {
        const userId = (payload.userId as string) ?? (payload.employeeId as string);
        if (!userId) return [];
        const user = await this.getUser(client, userId);
        if (!user) return [];
        const entryId = (payload.entryId as string) ?? aggId;
        return [{
          userId: user.id,
          locale: user.locale,
          dedupeKey: `time:${entryId}:corrected`,
        }];
      }

      case 'time.shift.flagged': {
        const managers = await this.getActiveManagers(client);
        const shiftId = (payload.shiftId as string) ?? aggId;
        return managers.map((m) => ({
          userId: m.id,
          locale: m.locale,
          dedupeKey: `shift:${shiftId}:flagged`,
        }));
      }

      case 'export.completed': {
        const userId = (payload.requestedBy as string) ?? (payload.userId as string);
        if (!userId) return [];
        const user = await this.getUser(client, userId);
        if (!user) return [];
        const exportId = (payload.exportJobId as string) ?? aggId;
        return [{
          userId: user.id,
          locale: user.locale,
          dedupeKey: `export:${exportId}:ready`,
        }];
      }

      default:
        return [];
    }
  }

  private async getActiveManagers(
    client: PoolClient,
  ): Promise<Array<{ id: string; locale: string }>> {
    const { rows } = await client.query<{ id: string; locale: string }>(
      `SELECT id, COALESCE(locale, 'de') AS locale
       FROM users
       WHERE role IN ('owner', 'manager') AND status = 'active' AND deleted_at IS NULL`,
    );
    return rows;
  }

  private async getUser(
    client: PoolClient,
    userId: string,
  ): Promise<{ id: string; locale: string } | null> {
    const { rows } = await client.query<{ id: string; locale: string }>(
      `SELECT id, COALESCE(locale, 'de') AS locale
       FROM users
       WHERE id = $1 AND status = 'active' AND deleted_at IS NULL`,
      [userId],
    );
    return rows[0] ?? null;
  }

  private async recordDeadLetter(job: ConsumerJob, error: Error): Promise<void> {
    await this.transactions.executeTransaction(async (client) => {
      await client.query(
        `INSERT INTO dead_letter_events (consumer, event_id, event_type, error, attempts)
         VALUES ($1, $2, $3, $4, 5)`,
        [
          job.consumer,
          job.event.event_id,
          job.event.event_type,
          (error.stack ?? error.message).slice(0, 4_000),
        ],
      );
    });
  }
}
