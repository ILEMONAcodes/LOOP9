import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { NotificationPolicyConsumer } from './consumers/notification-policy.consumer.js';
import type { TransactionService } from '../../database/transaction.service.js';
import type { QueueService } from '../../queue/queue.service.js';
import type { NotificationsService } from './services/notifications.service.js';
import type { DevicesService } from './services/devices.service.js';
import { NotificationTemplatesService } from './services/notification-templates.service.js';
import type { DomainEventEnvelope } from '../../queue/outbox.types.js';

describe('NotificationPolicyConsumer', () => {
  let consumer: NotificationPolicyConsumer;
  let mockTransactions: Partial<TransactionService>;
  let mockQueues: Partial<QueueService>;
  let mockNotificationsService: Partial<NotificationsService>;
  let mockDevicesService: Partial<DevicesService>;
  let templates: NotificationTemplatesService;
  let mockClient: Partial<PoolClient>;

  const EVENT_ID = '9a7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
  const ASSIGNEE_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
    };

    mockTransactions = {
      executeTransaction: vi.fn(async (cb) => cb(mockClient as PoolClient)),
    };

    mockQueues = {
      worker: vi.fn().mockReturnValue({ on: vi.fn(), close: vi.fn() }),
      closeWorker: vi.fn(),
    };

    mockNotificationsService = {
      createNotification: vi.fn().mockResolvedValue({ id: 'notif-1' }),
    };

    mockDevicesService = {
      deactivateUserDevices: vi.fn().mockResolvedValue(2),
    };

    templates = new NotificationTemplatesService();

    consumer = new NotificationPolicyConsumer(
      mockTransactions as TransactionService,
      mockQueues as QueueService,
      mockNotificationsService as NotificationsService,
      mockDevicesService as DevicesService,
      templates,
    );
  });

  it('enforces AC-V2 inbox deduplication: delivering event 3x yields exactly 1 effect', async () => {
    const event: DomainEventEnvelope = {
      event_id: EVENT_ID,
      event_type: 'task.assigned',
      event_version: 1,
      occurred_at: new Date().toISOString(),
      aggregate: { type: 'task', id: 'task-1', seq: 1 },
      actor: { id: 'admin-1', role: 'owner', source: 'api' },
      correlation_id: 'corr-1',
      causation_id: null,
      payload: { assigneeId: ASSIGNEE_ID, title: 'Fix plumbing' },
    };

    // First delivery: inserted into consumed_events
    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ rowCount: 1 }) // INSERT INTO consumed_events
      .mockResolvedValueOnce({ rows: [{ id: ASSIGNEE_ID, locale: 'de' }] }); // SELECT user

    await consumer.processEvent(event);
    expect(mockNotificationsService.createNotification).toHaveBeenCalledTimes(1);

    // Second delivery (duplicate): consumed_events returns rowCount: 0
    (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rowCount: 0 });
    await consumer.processEvent(event);

    // Third delivery (duplicate): consumed_events returns rowCount: 0
    (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rowCount: 0 });
    await consumer.processEvent(event);

    // Total notifications created is still strictly 1!
    expect(mockNotificationsService.createNotification).toHaveBeenCalledTimes(1);
  });

  it('handles employee.deactivated event by deactivating user devices', async () => {
    const event: DomainEventEnvelope = {
      event_id: 'deact-1',
      event_type: 'employee.deactivated',
      event_version: 1,
      occurred_at: new Date().toISOString(),
      aggregate: { type: 'user', id: ASSIGNEE_ID, seq: null },
      actor: { id: 'owner-1', role: 'owner', source: 'api' },
      correlation_id: 'corr-2',
      causation_id: null,
      payload: { userId: ASSIGNEE_ID },
    };

    (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rowCount: 1 });

    await consumer.processEvent(event);

    expect(mockDevicesService.deactivateUserDevices).toHaveBeenCalledWith(
      mockClient,
      ASSIGNEE_ID,
      'employee.deactivated',
    );
    expect(mockNotificationsService.createNotification).not.toHaveBeenCalled();
  });

  it('creates a push notification for every active chat receiver, excluding the sender', async () => {
    const event: DomainEventEnvelope = {
      event_id: 'chat-message-1',
      event_type: 'chat.message.created',
      event_version: 1,
      occurred_at: new Date().toISOString(),
      aggregate: { type: 'chat_message', id: 'message-1', seq: 7 },
      actor: { id: 'sender-1', role: 'member', source: 'api' },
      correlation_id: 'corr-chat-1',
      causation_id: null,
      payload: {
        messageId: 'message-1',
        roomId: 'room-1',
        seq: 7,
        senderId: 'sender-1',
      },
    };

    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ rowCount: 1 }) // INSERT INTO consumed_events
      .mockResolvedValueOnce({
        rows: [{ id: 'receiver-1', locale: 'en' }],
      });

    await consumer.processEvent(event);

    expect(mockNotificationsService.createNotification).toHaveBeenCalledWith(
      mockClient,
      expect.objectContaining({
        userId: 'receiver-1',
        type: 'chat.message.created',
        dedupeKey: 'chat:room-1:7',
        data: expect.objectContaining({
          roomId: 'room-1',
          messageId: 'message-1',
          seq: 7,
        }),
      }),
    );
    expect(mockNotificationsService.createNotification).toHaveBeenCalledTimes(1);
  });
});
