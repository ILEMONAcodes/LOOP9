import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { NotificationsService } from './services/notifications.service.js';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let mockPool: Partial<Pool>;
  let mockClient: Partial<PoolClient>;

  const USER_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
  const NOTIF_ID = '0e5b7514-9fdd-4c90-ae65-5fe1e9d615ac';

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
    };

    mockPool = {
      query: vi.fn(),
    };

    service = new NotificationsService(mockPool as Pool);
  });

  it('creates notification and queues push deliveries for active devices', async () => {
    const notifRow = {
      id: NOTIF_ID,
      user_id: USER_ID,
      type: 'task.assigned',
      title: 'New Task',
      body: 'Task assigned',
      data: { taskId: 'task-1' },
      dedupe_key: 'task:task-1:assigned:user-1',
      created_at: new Date(),
      read_at: null,
    };

    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ rows: [notifRow] }) // insert notification
      .mockResolvedValueOnce({ rows: [{ id: 'device-1' }, { id: 'device-2' }] }) // query active devices
      .mockResolvedValueOnce({ rowCount: 1 }) // insert push_delivery 1
      .mockResolvedValueOnce({ rowCount: 1 }) // insert push_delivery 2
      .mockResolvedValueOnce({ rowCount: 1 }); // append outbox_events

    const result = await service.createNotification(mockClient as PoolClient, {
      userId: USER_ID,
      type: 'task.assigned',
      title: 'New Task',
      body: 'Task assigned',
      data: { taskId: 'task-1' },
      dedupeKey: 'task:task-1:assigned:user-1',
    });

    expect(result).toEqual(notifRow);
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO push_deliveries'),
      [NOTIF_ID, 'device-1'],
    );
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO push_deliveries'),
      [NOTIF_ID, 'device-2'],
    );
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('notification.requested'),
      expect.any(Array),
    );
  });

  it('skips duplicate notification when conflict on (user_id, dedupe_key)', async () => {
    (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [] }); // ON CONFLICT DO NOTHING returned 0 rows

    const result = await service.createNotification(mockClient as PoolClient, {
      userId: USER_ID,
      type: 'task.assigned',
      title: 'New Task',
      body: 'Task assigned',
      dedupeKey: 'task:task-1:assigned:user-1',
    });

    expect(result).toBeNull();
    // Verify no device queries or deliveries created on duplicate
    expect(mockClient.query).toHaveBeenCalledTimes(1);
  });

  it('lists notifications with pagination and cursor', async () => {
    const notifs = [
      {
        id: 'n-1',
        user_id: USER_ID,
        title: 'Notification 1',
        created_at: new Date('2026-10-16T12:00:00Z'),
      },
    ];

    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: notifs });

    const result = await service.listNotifications(USER_ID, { limit: 10, unreadOnly: true });
    expect(result.items).toEqual(notifs);
    expect(result.hasMore).toBe(false);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining('read_at IS NULL'),
      expect.arrayContaining([USER_ID, 11]),
    );
  });

  it('marks a notification as read', async () => {
    const updated = { id: NOTIF_ID, user_id: USER_ID, read_at: new Date() };
    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [updated] });

    const result = await service.markAsRead(USER_ID, NOTIF_ID);
    expect(result).toEqual(updated);
  });

  it('throws NotFoundException when marking a non-existent notification as read', async () => {
    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [] });

    await expect(service.markAsRead(USER_ID, 'missing-id')).rejects.toThrow(NotFoundException);
  });
});
