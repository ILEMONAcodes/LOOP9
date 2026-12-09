import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';
import type { TaskPriority } from '../tasks.types.js';

export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(['low', 'normal', 'high', 'urgent'])
  priority?: TaskPriority;

  @IsOptional()
  @IsString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  accessInstructions?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}
