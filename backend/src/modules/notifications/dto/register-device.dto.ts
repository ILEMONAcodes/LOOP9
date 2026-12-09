import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import type { DevicePlatform } from '../notifications.types.js';

export class RegisterDeviceDto {
  @IsString()
  @IsNotEmpty()
  deviceId!: string;

  @IsString()
  @IsIn(['ios', 'android'])
  platform!: DevicePlatform;

  @IsString()
  @IsNotEmpty()
  expoPushToken!: string;

  @IsOptional()
  @IsString()
  appVersion?: string;
}
