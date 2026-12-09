import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import type { DayPart, LeaveType } from '../leave.types.js';

export class CreateLeaveRequestDto {
  @IsIn(['vacation', 'overtime_compensation', 'sick'])
  type!: LeaveType;

  @IsISO8601({ strict: true })
  startDate!: string; // YYYY-MM-DD

  @IsISO8601({ strict: true })
  endDate!: string; // YYYY-MM-DD

  @IsIn(['full', 'am', 'pm'])
  firstDayPart!: DayPart;

  @IsIn(['full', 'am', 'pm'])
  lastDayPart!: DayPart;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @IsOptional()
  @IsUUID('4')
  clientRequestId?: string;
}
