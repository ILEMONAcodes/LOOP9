import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { E164_PATTERN } from '../../auth/phone.util.js';
import { MIN_PASSWORD_LENGTH } from '../../auth/password-policy.js';

export type UserRole = 'owner' | 'manager' | 'technician';

/** users.status domain (CHECK constraint); 'inactive' is a frontend-only concept. */
export const USER_STATUSES = [
  'invited',
  'active',
  'deactivated',
  'pending_verification',
  'pending_approval',
] as const;

export const PROJECT_WORK_TYPES = ['wdvs', 'painting', 'renovation', 'demolition', 'other'] as const;

/** ISO-8601 weekday: 1 = Monday … 7 = Sunday (Europe/Berlin local time). */
export const SCHEDULE_DAY_OF_WEEK_MIN = 1;
export const SCHEDULE_DAY_OF_WEEK_MAX = 7;

const TIME_FORMAT = /^([01]\d|2[0-3]):[0-5]\d$/;
export class ProjectScheduleRowDto {
  @IsIn(['window', 'break']) kind!: 'window' | 'break';
  @Type(() => Number) @IsInt() @Min(SCHEDULE_DAY_OF_WEEK_MIN) @Max(SCHEDULE_DAY_OF_WEEK_MAX) day!: number;
  @Matches(TIME_FORMAT) start!: string;
  @Matches(TIME_FORMAT) end!: string;
}

export class ListUsersQueryDto {
  @IsOptional() @IsIn(['owner', 'manager', 'technician']) role?: UserRole;
  @IsOptional() @IsIn(USER_STATUSES) status?: (typeof USER_STATUSES)[number];
}

export class CreateUserDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(MIN_PASSWORD_LENGTH) password!: string;
  @IsString() @Length(1, 100) firstName!: string;
  @IsString() @Length(1, 100) lastName!: string;
  @IsIn(['owner', 'manager', 'technician']) role!: UserRole;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s\-().]/g, '') : value))
  @Matches(E164_PATTERN, { message: 'phone must be E.164 with a leading + (e.g. +491701234567)' })
  phone?: string;
  @IsOptional() @IsString() personnelNumber?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1440) dailyTargetMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10080) weeklyTargetMinutes?: number;
  @IsOptional() @IsString() @Length(2, 10) locale?: string;
  @IsOptional() @IsBoolean() driverLicense?: boolean | null;
  @IsOptional() @IsBoolean() mobileEnabled?: boolean | null;
  @IsOptional() @IsBoolean() locationVerification?: boolean | null;
}

export class UpdateUserDto {
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MinLength(MIN_PASSWORD_LENGTH) password?: string;
  @IsOptional() @IsString() @Length(1, 100) firstName?: string;
  @IsOptional() @IsString() @Length(1, 100) lastName?: string;
  @IsOptional() @IsIn(['owner', 'manager', 'technician']) role?: UserRole;
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const stripped = value.replace(/[\s\-().]/g, '');
    return stripped === '' ? null : stripped;
  })
  @Matches(E164_PATTERN, { message: 'phone must be E.164 with a leading + (e.g. +491701234567)' })
  phone?: string | null;
  @IsOptional() @IsString() personnelNumber?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(1440) dailyTargetMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10080) weeklyTargetMinutes?: number | null;
  @IsOptional() @IsString() @Length(2, 10) locale?: string;
  /** Single free-form address line; only admin paths see it (§7). */
  @IsOptional() @IsString() @Length(1, 500) address?: string | null;
  @IsOptional() @IsBoolean() driverLicense?: boolean | null;
  @IsOptional() @IsBoolean() mobileEnabled?: boolean | null;
  @IsOptional() @IsBoolean() locationVerification?: boolean | null;
}

export class ClientDto {
  @IsString() @Length(1, 200) name!: string;
  @IsOptional() @IsString() @Length(1, 100) externalRef?: string | null;
  @IsOptional() @IsString() @Length(1, 120) contactName?: string | null;
  @IsOptional() @IsEmail() email?: string | null;
  @IsOptional() @IsString() @Length(1, 40) phone?: string | null;
}

export class UpdateClientDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsString() @Length(1, 100) externalRef?: string | null;
  @IsOptional() @IsString() @Length(1, 120) contactName?: string | null;
  @IsOptional() @IsEmail() email?: string | null;
  @IsOptional() @IsString() @Length(1, 40) phone?: string | null;
}

export class ProjectDto {
  @IsOptional() @IsUUID() clientId?: string | null;
  @IsString() @Length(1, 200) name!: string;
  @IsString() @Length(1, 80) code!: string;
  @IsOptional() @IsString() @Length(1, 500) address?: string | null;
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @Type(() => Number) @IsInt() @Min(25) @Max(2000) geofenceRadiusM!: number;
  @IsOptional() @IsString() accessInstructions?: string | null;
  @IsOptional() @IsIn(['planned', 'active', 'completed', 'archived']) status?: string;
  @IsOptional() @IsIn(PROJECT_WORK_TYPES) workType?: (typeof PROJECT_WORK_TYPES)[number] | null;
  @IsOptional() @IsString() @Length(1, 20) unit?: string | null;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) pricePer?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) eurPerHour?: number | null;
  @IsOptional() @IsDateString() startDate?: string | null;
  @IsOptional() @IsDateString() endDate?: string | null;
  @IsOptional() @IsDateString() reminderDate?: string | null;
  @IsOptional() @IsBoolean() timecalculation?: boolean;
  /** Screenshot 218 schedule; present = replace all rows (window Kill + quick re-Enter). */
  @IsOptional() @IsArray() @ArrayUnique() @ValidateNested({ each: true }) @Type(() => ProjectScheduleRowDto)
  schedule?: ProjectScheduleRowDto[];
}

export class UpdateProjectDto {
  @IsOptional() @IsUUID() clientId?: string | null;
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsString() @Length(1, 80) code?: string;
  @IsOptional() @IsString() @Length(1, 500) address?: string | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(25) @Max(2000) geofenceRadiusM?: number;
  @IsOptional() @IsString() accessInstructions?: string | null;
  @IsOptional() @IsIn(['planned', 'active', 'completed', 'archived']) status?: string;
  @IsOptional() @IsIn(PROJECT_WORK_TYPES) workType?: (typeof PROJECT_WORK_TYPES)[number] | null;
  @IsOptional() @IsString() @Length(1, 20) unit?: string | null;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) pricePer?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) eurPerHour?: number | null;
  @IsOptional() @IsDateString() startDate?: string | null;
  @IsOptional() @IsDateString() endDate?: string | null;
  @IsOptional() @IsDateString() reminderDate?: string | null;
  @IsOptional() @IsBoolean() timecalculation?: boolean;
  @IsOptional() @IsArray() @ArrayUnique() @ValidateNested({ each: true }) @Type(() => ProjectScheduleRowDto)
  schedule?: ProjectScheduleRowDto[];
}

export class ProjectAssignmentDto {
  @IsUUID() userId!: string;
  @IsDateString() from!: string;
  @IsOptional() @IsDateString() to?: string | null;
}

export class UpdateProjectAssignmentDto {
  @IsOptional() @IsDateString() to?: string | null;
  @IsOptional() @IsIn(['active', 'ended']) status?: 'active' | 'ended';
}

export class VehicleDto {
  @IsString() @Length(1, 30) plate!: string;
  @IsOptional() @IsString() @Length(1, 120) label?: string | null;
}

export class UpdateVehicleDto {
  @IsOptional() @IsString() @Length(1, 30) plate?: string;
  @IsOptional() @IsString() @Length(1, 120) label?: string | null;
}

export class EndAssignmentDto {
  @IsDateString() validTo!: string;
}

export class VehicleAssignmentDto {
  @IsUUID() userId!: string;
  @IsDateString() validFrom!: string;
  @IsOptional() @IsDateString() validTo?: string | null;
}

export class CostRateDto {
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) laborRatePerHour!: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) travelRatePerHour!: number;
  @IsDateString() validFrom!: string;
  @IsOptional() @IsDateString() validTo?: string | null;
}

export class CompanySettingsDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsString() @Length(1, 100) timezone?: string;
  @IsOptional() @IsString() @Length(1, 20) holidayRegion?: string | null;
  @IsOptional() @IsBoolean() geofenceEnabled?: boolean;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(366) defaultVacationDays?: number;
}

export class CreateGroupRoomDto {
  @IsString() @Length(1, 200) name!: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) memberIds?: string[];
}

export class AuditQueryDto {
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @IsString() @Length(1, 100) action?: string;
  @IsOptional() @IsString() @Length(1, 100) entityType?: string;
  @IsOptional() @IsUUID() actorId?: string;
}

export class JobTitleDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 60)
  name!: string;
}

export class UpdateJobTitleDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 60)
  name!: string;
}
