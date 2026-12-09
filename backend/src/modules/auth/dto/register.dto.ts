import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { MIN_PASSWORD_LENGTH } from '../password-policy.js';

/** E.164 is validated in the service (422 VALIDATION per plan.md §3). */
export class RegisterDto {
  @IsString()
  @MinLength(1)
  phone!: string;

  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  password!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  firstName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  lastName!: string;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  personnelNumber?: string;

  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  acceptedTerms!: boolean;

  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  driverLicense?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  projectCode?: string;
}
