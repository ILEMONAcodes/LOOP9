import { IsNumber, IsOptional, IsUUID, IsString, MaxLength, Min } from 'class-validator';

/**
 * plan.md decision 4: `materialId` XOR `manualName` — catalog consumption keeps
 * stock/idempotency semantics; manual entries never touch inventory.
 * Attribution (task/project) is optional.
 */
export class ConsumeMaterialDto {
  @IsOptional()
  @IsUUID()
  materialId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  manualName?: string;

  // Required for manual entries; ignored for catalog consumption (catalog unit wins).
  @IsOptional()
  @IsString()
  @MaxLength(20)
  unit?: string;

  @IsNumber()
  @Min(0.001)
  quantity!: number;

  @IsOptional()
  @IsUUID()
  taskId?: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsUUID()
  clientRequestId?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
