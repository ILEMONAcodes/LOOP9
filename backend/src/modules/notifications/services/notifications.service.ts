import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../../database/database.constants.js';
import type { ListNotificationsDto } from '../dto/list-notifications.dto.js';
import type {
  NotificationListResponse,
  NotificationRecord,
  NotificationRequest,
} from '../notifications.types.js';

@Injectable()
export class NotificationsService {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async createNotification(
    client: PoolClient,
    request: NotificationRequest,
  ): Promise<NotificationRecord | null> {
    const { rows } = await client.query<NotificationRecord>(
      `INSERT INTO notifications (user_id, type, title, body, data, dedupe_key)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (user_id, dedupe_key) DO NOTHING
       RETURNING id, user_id, type, title, body, data, dedupe_key, created_at, read_at`,
      [
        request.userId,
        request.type,
        request.title,
        request.body,
        JSON.stringify(request.data ?? {}),
        request.dedupeKey,
      ],
    );

    const notification = rows[0];
    if (!notification) {
      // Duplicate event with same dedupe_key for this user was skipped per DDS §11 / AC-V2
      return null;
    }

    // Find all active devices for this user
    const { rows: devices } = await client.query<{ id: string }>(
      `SELECT id FROM user_devices WHERE user_id = $1 AND is_active = true`,
      [request.userId],
    );

    if (devices.length > 0) {
      for (const device of devices) {
        await client.query(
          `INSERT INTO push_deliveries (notification_id, device_id, status)
           VALUES ($1, $2, 'queued')`,
          [notification.id, device.id],
        );
      }

      await client.query(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
         VALUES ('notification.requested', 'notification', $1, $2::jsonb)`,
        [notification.id, JSON.stringify({ notificationId: notification.id, userId: request.userId })],
      );
    }

    return notification;
  }

  async listNotifications(
    userId: string,
    query: ListNotificationsDto,
  ): Promise<NotificationListResponse> {
    const limit = query.limit ?? 20;
    const params: unknown[] = [userId];
    const where: string[] = ['user_id = $1'];

    if (query.unreadOnly) {
      where.push('read_at IS NULL');
    }

    if (query.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) as {
          at: string;
          id: string;
        };
        if (!decoded.at || !decoded.id || Number.isNaN(Date.parse(decoded.at))) {
          throw new Error('Invalid cursor timestamp');
        }
        params.push(decoded.at, decoded.id);
        where.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
      } catch {
        throw new ConflictException({ code: 'INVALID_CURSOR', message: 'Cursor is malformed' });
      }
    }

    params.push(limit + 1);
    const { rows } = await this.pool.query<NotificationRecord>(
      `SELECT id, user_id, type, title, body, data, dedupe_key, created_at, read_at
       FROM notifications
       WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT $${params.length}`,
      params,
    );

    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);

    let nextCursor: string | null = null;
    if (hasMore && items.length > 0) {
      const last = items[items.length - 1];
      nextCursor = Buffer.from(
        JSON.stringify({ at: last.created_at.toISOString(), id: last.id }),
      ).toString('base64url');
    }

    return { items, nextCursor, hasMore };
  }

  async markAsRead(userId: string, notificationId: string): Promise<NotificationRecord> {
    const { rows } = await this.pool.query<NotificationRecord>(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND user_id = $2
       RETURNING id, user_id, type, title, body, data, dedupe_key, created_at, read_at`,
      [notificationId, userId],
    );

    if (!rows[0]) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Notification not found or not owned by user',
      });
    }

    return rows[0];
  }

  async markAllAsRead(userId: string): Promise<number> {
    const result = await this.pool.query(
      `UPDATE notifications
       SET read_at = now()
       WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    );
    return result.rowCount ?? 0;
  }
}
