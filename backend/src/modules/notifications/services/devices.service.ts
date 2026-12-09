import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../../database/database.constants.js';
import { TransactionService } from '../../../database/transaction.service.js';
import type { RegisterDeviceDto } from '../dto/register-device.dto.js';
import type { DeviceRecord } from '../notifications.types.js';
import { EXPO_CLIENT_TOKEN, type IExpoClient } from './expo-client.provider.js';

@Injectable()
export class DevicesService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
    @Inject(EXPO_CLIENT_TOKEN) private readonly expoClient: IExpoClient,
  ) {}

  async registerDevice(userId: string, dto: RegisterDeviceDto): Promise<DeviceRecord> {
    if (!this.expoClient.isExpoPushToken(dto.expoPushToken)) {
      throw new BadRequestException({
        code: 'INVALID_EXPO_PUSH_TOKEN',
        message: 'Supplied token is not a valid Expo push token',
      });
    }

    return this.transactions.executeTransaction(async (client) => {
      // expo_push_token is globally unique (including inactive rows). Remove a
      // previous owner before the device upsert so re-registering a token cannot
      // fail on the token constraint after merely deactivating that row.
      await client.query(
        `DELETE FROM user_devices
         WHERE expo_push_token = $1
           AND (user_id <> $2 OR device_id <> $3)`,
        [dto.expoPushToken, userId, dto.deviceId],
      );

      const { rows } = await client.query<DeviceRecord>(
        `INSERT INTO user_devices (
           user_id, device_id, platform, expo_push_token, app_version, is_active, invalidated_reason, last_seen_at
         )
         VALUES ($1, $2, $3, $4, $5, true, NULL, now())
         ON CONFLICT (user_id, device_id)
         DO UPDATE SET
           platform = EXCLUDED.platform,
           expo_push_token = EXCLUDED.expo_push_token,
           app_version = EXCLUDED.app_version,
           is_active = true,
           invalidated_reason = NULL,
           last_seen_at = now()
         RETURNING id, user_id, device_id, platform, expo_push_token, app_version, is_active, invalidated_reason, last_seen_at`,
        [userId, dto.deviceId, dto.platform, dto.expoPushToken, dto.appVersion ?? null],
      );

      return rows[0];
    });
  }

  async deactivateDevice(userId: string, deviceIdentifier: string): Promise<DeviceRecord> {
    const { rows } = await this.pool.query<DeviceRecord>(
      `UPDATE user_devices
       SET is_active = false, invalidated_reason = 'unregistered'
       WHERE user_id = $1 AND (id::text = $2 OR device_id = $2)
       RETURNING id, user_id, device_id, platform, expo_push_token, app_version, is_active, invalidated_reason, last_seen_at`,
      [userId, deviceIdentifier],
    );

    if (!rows[0]) {
      throw new NotFoundException({
        code: 'DEVICE_NOT_FOUND',
        message: 'Device not found or not owned by user',
      });
    }

    return rows[0];
  }

  async deactivateUserDevices(
    client: PoolClient,
    userId: string,
    reason = 'user_deactivated',
  ): Promise<number> {
    const result = await client.query(
      `UPDATE user_devices
       SET is_active = false, invalidated_reason = $2
       WHERE user_id = $1 AND is_active = true`,
      [userId, reason],
    );
    return result.rowCount ?? 0;
  }

  async markDeviceInvalid(
    client: PoolClient,
    deviceId: string,
    reason: string,
  ): Promise<void> {
    await client.query(
      `UPDATE user_devices
       SET is_active = false, invalidated_reason = $2
       WHERE id = $1`,
      [deviceId, reason],
    );
  }

  async getActiveDevices(client: PoolClient, userId: string): Promise<DeviceRecord[]> {
    const { rows } = await client.query<DeviceRecord>(
      `SELECT id, user_id, device_id, platform, expo_push_token, app_version, is_active, invalidated_reason, last_seen_at
       FROM user_devices
       WHERE user_id = $1 AND is_active = true`,
      [userId],
    );
    return rows;
  }
}
