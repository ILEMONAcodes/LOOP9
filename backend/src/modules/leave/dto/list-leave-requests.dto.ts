import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import type { LeaveStatus } from '../leave.types.js';

export class ListLeaveRequestsDto {
  @IsOptional()
  @IsUUID('4')
  userId?: string;

  @IsOptional()
  @IsIn(['pending', 'approved', 'rejected', 'cancelled'])
  status?: LeaveStatus;

  // plan.md decision 10 / contract M3: server-side type filtering.
  @IsOptional()
  @IsIn(['vacation', 'overtime_compensation', 'sick'])
  type?: LeaveStatus | string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  year?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @IsString()
  cursor?: string;
}
