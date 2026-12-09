import { IsString, MinLength } from 'class-validator';
import { MIN_PASSWORD_LENGTH } from '../password-policy.js';

export class ChangePasswordDto {
  @IsString()
  currentPassword!: string;

  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  newPassword!: string;
}
