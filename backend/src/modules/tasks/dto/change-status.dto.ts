import { IsIn, IsInt, IsOptional, Min } from 'class-validator';
import type { TaskStatus } from '../tasks.types.js';

export class ChangeStatusDto {
  @IsIn(['open', 'in_progress', 'done', 'cancelled'])
  toStatus!: TaskStatus;

  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}
