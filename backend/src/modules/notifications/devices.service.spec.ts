import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { DevicesService } from './services/devices.service.js';
import type { TransactionService } from '../../database/transaction.service.js';
import type { IExpoClient } from './services/expo-client.provider.js';

describe('DevicesService', () => {
  let service: DevicesService;
  let mockPool: Partial<Pool>;
  let mockTransactions: Partial<TransactionService>;
  let mockExpoClient: IExpoClient;
  let mockClient: Partial<PoolClient>;

  const USER_A = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
  const USER_B = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
  const VALID_TOKEN = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]';
  const INVALID_TOKEN = 'invalid-token';

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
    };

    mockPool = {
      query: vi.fn(),
    };

    mockTransactions = {
      executeTransaction: vi.fn(async (cb) => cb(mockClient as PoolClient)),
    };

    mockExpoClient = {
      isExpoPushToken: vi.fn((token) => String(token).startsWith('ExponentPushToken[')),
      chunkPushNotifications: vi.fn((msgs) => [msgs]),
      sendPushNotificationsAsync: vi.fn().mockResolvedValue([]),
      chunkPushNotificationReceiptIds: vi.fn((ids) => [ids]),
      getPushNotificationReceiptsAsync: vi.fn().mockResolvedValue({}),
    };

    service = new DevicesService(
      mockPool as Pool,
      mockTransactions as TransactionService,
      mockExpoClient,
    );
  });

  it('rejects an invalid Expo push token', async () => {
    await expect(
      service.registerDevice(USER_A, {
        deviceId: 'device-1',
        platform: 'ios',
        expoPushToken: INVALID_TOKEN,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('registers a valid device and handles token moving from another user', async () => {
    const mockRow = {
      id: 'device-row-1',
      user_id: USER_A,
      device_id: 'phone-1',
      platform: 'ios',
      expo_push_token: VALID_TOKEN,
      is_active: true,
      last_seen_at: new Date(),
    };

    (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rowCount: 1 }); // remove prior token owner
    (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [mockRow] }); // upsert

    const result = await service.registerDevice(USER_A, {
      deviceId: 'phone-1',
      platform: 'ios',
      expoPushToken: VALID_TOKEN,
    });

    expect(result).toEqual(mockRow);
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM user_devices'),
      [VALID_TOKEN, USER_A, 'phone-1'],
    );
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO user_devices'),
      [USER_A, 'phone-1', 'ios', VALID_TOKEN, null],
    );
  });

  it('deactivates an existing device', async () => {
    const mockRow = {
      id: 'device-row-1',
      user_id: USER_A,
      device_id: 'phone-1',
      is_active: false,
      invalidated_reason: 'unregistered',
    };

    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [mockRow] });

    const result = await service.deactivateDevice(USER_A, 'phone-1');
    expect(result).toEqual(mockRow);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining("SET is_active = false, invalidated_reason = 'unregistered'"),
      [USER_A, 'phone-1'],
    );
  });

  it('throws NotFoundException when deactivating non-existent device', async () => {
    (mockPool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [] });

    await expect(service.deactivateDevice(USER_A, 'missing-device')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('deactivates all user devices when requested', async () => {
    (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rowCount: 3 });

    const count = await service.deactivateUserDevices(
      mockClient as PoolClient,
      USER_B,
      'user_deactivated',
    );
    expect(count).toBe(3);
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE user_devices'),
      [USER_B, 'user_deactivated'],
    );
  });
});
