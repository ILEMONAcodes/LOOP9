import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { PushDispatcherWorker } from './workers/push-dispatcher.worker.js';
import type { QueueService } from '../../queue/queue.service.js';
import type { IExpoClient } from './services/expo-client.provider.js';

describe('PushDispatcherWorker', () => {
  let worker: PushDispatcherWorker;
  let mockPool: Partial<Pool>;
  let mockClient: Partial<PoolClient>;
  let mockQueues: Partial<QueueService>;
  let mockExpoClient: IExpoClient;

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };

    mockPool = {
      connect: vi.fn().mockResolvedValue(mockClient as PoolClient),
      query: vi.fn(),
    };

    mockQueues = {
      worker: vi.fn().mockReturnValue({ on: vi.fn(), close: vi.fn() }),
      closeWorker: vi.fn(),
    };

    mockExpoClient = {
      isExpoPushToken: vi.fn((token) => String(token).startsWith('ExponentPushToken[')),
      chunkPushNotifications: vi.fn((msgs) => [msgs]),
      sendPushNotificationsAsync: vi.fn(),
      chunkPushNotificationReceiptIds: vi.fn((ids) => [ids]),
      getPushNotificationReceiptsAsync: vi.fn(),
    };

    worker = new PushDispatcherWorker(
      mockPool as Pool,
      mockQueues as QueueService,
      mockExpoClient,
    );
  });

  it('dispatches queued delivery successfully and records ticket ID', async () => {
    const candidate = {
      id: 'del-1',
      notification_id: 'notif-1',
      device_id: 'dev-1',
      attempts: 0,
      title: 'Hello',
      body: 'World',
      data: {},
      expo_push_token: 'ExponentPushToken[123]',
      platform: 'ios',
      user_id: 'u-1',
    };

    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({ rows: [candidate] }) // SELECT queued
      .mockResolvedValueOnce({}); // COMMIT

    (mockExpoClient.sendPushNotificationsAsync as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { status: 'ok', id: 'ticket-123' },
    ]);

    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({}); // UPDATE status = submitted

    const dispatched = await worker.dispatchPendingDeliveries();
    expect(dispatched).toBe(1);
    expect(mockExpoClient.sendPushNotificationsAsync).toHaveBeenCalledWith([
      expect.objectContaining({ to: 'ExponentPushToken[123]', title: 'Hello' }),
    ]);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'submitted'"),
      ['del-1', 'ticket-123'],
    );
  });

  it('handles DeviceNotRegistered ticket error by deactivating token', async () => {
    const candidate = {
      id: 'del-2',
      notification_id: 'notif-2',
      device_id: 'dev-2',
      attempts: 0,
      title: 'Alert',
      body: 'Test',
      data: {},
      expo_push_token: 'ExponentPushToken[old]',
      platform: 'android',
      user_id: 'u-2',
    };

    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({ rows: [candidate] }) // SELECT queued
      .mockResolvedValueOnce({}); // COMMIT

    (mockExpoClient.sendPushNotificationsAsync as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        status: 'error',
        message: '"ExponentPushToken[old]" is not a registered push key.',
        details: { error: 'DeviceNotRegistered' },
      },
    ]);

    (mockPool.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({}) // UPDATE push_deliveries status = device_invalid
      .mockResolvedValueOnce({}); // UPDATE user_devices is_active = false

    const dispatched = await worker.dispatchPendingDeliveries();
    expect(dispatched).toBe(1);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'device_invalid'"),
      ['del-2'],
    );
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining("invalidated_reason = 'DeviceNotRegistered'"),
      ['dev-2'],
    );
  });

  it('checks receipts and marks delivery receipt_ok on success', async () => {
    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      rows: [{ id: 'del-1', device_id: 'dev-1', expo_ticket_id: 'ticket-1' }],
    });

    (mockExpoClient.getPushNotificationReceiptsAsync as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      'ticket-1': { status: 'ok' },
    });

    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({}); // UPDATE receipt_ok

    const count = await worker.checkSubmittedReceipts(15);
    expect(count).toBe(1);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'receipt_ok'"),
      ['del-1'],
    );
  });
});
