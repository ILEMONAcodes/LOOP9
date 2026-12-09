import { IsInt, IsOptional, IsUUID, Min, ValidateIf } from 'class-validator';

export class AssignTaskDto {
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  assigneeId!: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}
