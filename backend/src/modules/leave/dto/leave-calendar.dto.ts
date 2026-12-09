import { IsISO8601, IsOptional, IsUUID } from 'class-validator';

export class LeaveCalendarDto {
  @IsISO8601({ strict: true })
  startDate!: string; // YYYY-MM-DD

  @IsISO8601({ strict: true })
  endDate!: string; // YYYY-MM-DD

  @IsOptional()
  @IsUUID('4')
  userId?: string;
}
