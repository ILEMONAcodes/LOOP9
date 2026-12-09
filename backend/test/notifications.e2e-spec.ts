import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { describe, beforeAll, afterAll, it, expect, vi } from 'vitest';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { DevicesController } from '../src/modules/notifications/controllers/devices.controller.js';
import { NotificationsController } from '../src/modules/notifications/controllers/notifications.controller.js';
import { DevicesService } from '../src/modules/notifications/services/devices.service.js';
import { NotificationsService } from '../src/modules/notifications/services/notifications.service.js';

const JWT_SECRET = 'notifications-e2e-only-secret-with-over-32-chars';
const USER_A = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const USER_B = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';

describe('Notifications & Devices E2E', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const devicesMap = new Map<string, any>();
  const notifsMap = new Map<string, any>();

  const devicesService = {
    registerDevice: vi.fn(async (userId: string, dto: any) => {
      // Token reassignment: if token belongs to another user, deactivate it
      for (const [key, dev] of devicesMap.entries()) {
        if (dev.expo_push_token === dto.expoPushToken && dev.user_id !== userId) {
          devicesMap.set(key, { ...dev, is_active: false, invalidated_reason: 'token_reassigned' });
        }
      }

      const key = `${userId}:${dto.deviceId}`;
      const record = {
        id: `device-${devicesMap.size + 1}`,
        user_id: userId,
        device_id: dto.deviceId,
        platform: dto.platform,
        expo_push_token: dto.expoPushToken,
        app_version: dto.appVersion ?? null,
        is_active: true,
        invalidated_reason: null,
        last_seen_at: new Date(),
      };
      devicesMap.set(key, record);
      return record;
    }),
    deactivateDevice: vi.fn(async (userId: string, idOrDeviceId: string) => {
      for (const [key, dev] of devicesMap.entries()) {
        if (dev.user_id === userId && (dev.id === idOrDeviceId || dev.device_id === idOrDeviceId)) {
          const updated = { ...dev, is_active: false, invalidated_reason: 'unregistered' };
          devicesMap.set(key, updated);
          return updated;
        }
      }
      const err = new Error('Device not found');
      (err as any).status = 404;
      throw err;
    }),
  };

  const notificationsService = {
    listNotifications: vi.fn(async (userId: string, query: any) => {
      const items = Array.from(notifsMap.values()).filter((n) => {
        if (n.user_id !== userId) return false;
        if (query.unreadOnly && n.read_at !== null) return false;
        return true;
      });
      return { items, nextCursor: null, hasMore: false };
    }),
    markAsRead: vi.fn(async (userId: string, id: string) => {
      const notif = notifsMap.get(id);
      if (!notif || notif.user_id !== userId) {
        const err = new Error('Notification not found');
        (err as any).status = 404;
        throw err;
      }
      const updated = { ...notif, read_at: new Date() };
      notifsMap.set(id, updated);
      return updated;
    }),
    markAllAsRead: vi.fn(async (userId: string) => {
      let count = 0;
      for (const [id, notif] of notifsMap.entries()) {
        if (notif.user_id === userId && notif.read_at === null) {
          notifsMap.set(id, { ...notif, read_at: new Date() });
          count++;
        }
      }
      return count;
    }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [DevicesController, NotificationsController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: DevicesService, useValue: devicesService },
        { provide: NotificationsService, useValue: notificationsService },
      ],
    }).compile();

    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  function token(userId: string, role = 'technician'): string {
    return jwt.sign(
      { sub: userId, sid: `session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '5m', algorithm: 'HS256' },
    );
  }

  it('rejects unauthenticated requests to device and notification endpoints', async () => {
    const resDev = await app.inject({
      method: 'POST',
      url: '/api/v1/devices',
      payload: {
        deviceId: 'phone-1',
        platform: 'ios',
        expoPushToken: 'ExponentPushToken[abc]',
      },
    });
    expect(resDev.statusCode).toBe(401);

    const resNotif = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications',
    });
    expect(resNotif.statusCode).toBe(401);
  });

  it('registers a device token for User A', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/devices',
      headers: { authorization: `Bearer ${token(USER_A)}` },
      payload: {
        deviceId: 'pixel-9',
        platform: 'android',
        expoPushToken: 'ExponentPushToken[shared-device-token]',
        appVersion: '1.2.0',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user_id).toBe(USER_A);
    expect(body.expo_push_token).toBe('ExponentPushToken[shared-device-token]');
    expect(body.is_active).toBe(true);
  });

  it('transfers token ownership to User B when registering on the same device', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/devices',
      headers: { authorization: `Bearer ${token(USER_B)}` },
      payload: {
        deviceId: 'pixel-9-user-b',
        platform: 'android',
        expoPushToken: 'ExponentPushToken[shared-device-token]',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user_id).toBe(USER_B);
    expect(body.is_active).toBe(true);

    // Verify User A's registration was marked inactive
    const userADevice = devicesMap.get(`${USER_A}:pixel-9`);
    expect(userADevice.is_active).toBe(false);
    expect(userADevice.invalidated_reason).toBe('token_reassigned');
  });

  it('deactivates User B device', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/devices/pixel-9-user-b',
      headers: { authorization: `Bearer ${token(USER_B)}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.is_active).toBe(false);
    expect(body.invalidated_reason).toBe('unregistered');
  });

  it('lists notifications and marks them as read', async () => {
    const notifId = 'notif-task-1';
    notifsMap.set(notifId, {
      id: notifId,
      user_id: USER_A,
      type: 'task.assigned',
      title: 'Neue Aufgabe',
      body: 'Projekt Wartung',
      read_at: null,
      created_at: new Date(),
    });

    // 1. List unread notifications
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications?unreadOnly=true',
      headers: { authorization: `Bearer ${token(USER_A)}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items.length).toBe(1);

    // 2. Mark as read
    const readRes = await app.inject({
      method: 'POST',
      url: `/api/v1/notifications/${notifId}/read`,
      headers: { authorization: `Bearer ${token(USER_A)}` },
    });
    expect(readRes.statusCode).toBe(200);
    expect(readRes.json().read_at).not.toBeNull();

    // 3. Re-check unread list
    const unreadRes = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications?unreadOnly=true',
      headers: { authorization: `Bearer ${token(USER_A)}` },
    });
    expect(unreadRes.statusCode).toBe(200);
    expect(unreadRes.json().items.length).toBe(0);
  });
});
