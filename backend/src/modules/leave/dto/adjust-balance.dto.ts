import { IsIn, IsInt, IsNumber, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import type { LeaveType } from '../leave.types.js';

export class AdjustBalanceDto {
  @IsIn(['vacation', 'overtime_compensation'])
  type!: LeaveType;

  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year!: number;

  @Type(() => Number)
  @IsNumber()
  days!: number; // Positive to grant, negative to deduct

  @IsString()
  @MaxLength(500)
  note!: string;
}
