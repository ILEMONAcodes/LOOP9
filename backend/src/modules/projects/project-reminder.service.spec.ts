import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { Pool, PoolClient } from 'pg';
import { ProjectReminderService } from './project-reminder.service.js';
import type { NotificationsService } from '../notifications/services/notifications.service.js';

describe('ProjectReminderService', () => {
  let service: ProjectReminderService;
  let mockPool: Partial<Pool>;
  let mockClient: Partial<PoolClient>;
  let mockNotifications: Partial<NotificationsService>;
  let mockConfig: Partial<ConfigService>;

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };

    mockPool = {
      connect: vi.fn().mockResolvedValue(mockClient as PoolClient),
      query: vi.fn(),
    };

    mockNotifications = {
      createNotification: vi.fn(),
    };

    mockConfig = {
      get: vi.fn().mockReturnValue('0'), // disable timer in tests
    };

    service = new ProjectReminderService(
      mockPool as Pool,
      mockNotifications as NotificationsService,
      mockConfig as ConfigService,
    );
  });

  it('does nothing when no projects have due reminders', async () => {
    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ rows: [{ timezone: 'Europe/Berlin' }] }) // timezone
      .mockResolvedValueOnce({ rows: [] }); // projects

    const count = await service.dispatchDueReminders(mockClient as PoolClient);

    expect(count).toBe(0);
    expect(mockNotifications.createNotification).not.toHaveBeenCalled();
  });

  it('dispatches notifications for due projects to active managers and owners', async () => {
    const projects = [
      { id: 'proj-1', name: 'Villa Renovation', code: 'PRJ-101', reminder_date: '2026-11-10' },
      { id: 'proj-2', name: 'Painting Job', code: 'PRJ-102', reminder_date: '2026-11-11' },
    ];
    const recipients = [
      { id: 'mgr-1' },
      { id: 'owner-1' },
    ];

    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ rows: [{ timezone: 'Europe/Berlin' }] }) // timezone
      .mockResolvedValueOnce({ rows: projects }) // projects
      .mockResolvedValueOnce({ rows: recipients }); // recipients

    (mockNotifications.createNotification as ReturnType<typeof vi.fn>)
      .mockResolvedValue({ id: 'notif-1' });

    const count = await service.dispatchDueReminders(mockClient as PoolClient);

    expect(count).toBe(4); // 2 projects * 2 managers
    expect(mockNotifications.createNotification).toHaveBeenCalledTimes(4);
    expect(mockNotifications.createNotification).toHaveBeenCalledWith(
      mockClient,
      expect.objectContaining({
        userId: 'mgr-1',
        type: 'project_reminder',
        title: 'Project Reminder: Villa Renovation',
        dedupeKey: 'project_reminder:proj-1:2026-11-10',
      }),
    );
  });

  it('skips duplicate notifications when createNotification returns null', async () => {
    const projects = [
      { id: 'proj-1', name: 'Villa Renovation', code: 'PRJ-101', reminder_date: '2026-11-10' },
    ];
    const recipients = [{ id: 'mgr-1' }];

    (mockClient.query as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ rows: [{ timezone: 'Europe/Berlin' }] })
      .mockResolvedValueOnce({ rows: projects })
      .mockResolvedValueOnce({ rows: recipients });

    (mockNotifications.createNotification as ReturnType<typeof vi.fn>)
      .mockResolvedValue(null); // deduplicated

    const count = await service.dispatchDueReminders(mockClient as PoolClient);

    expect(count).toBe(0);
  });

  it('cleans up timer on destroy', () => {
    mockConfig.get = vi.fn().mockReturnValue('60');
    service.onModuleInit();
    expect(() => service.onModuleDestroy()).not.toThrow();
  });
});
