import {
  IsArray,
  IsUUID,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Op field limits from the ARCHITECTURE.md §7 request envelope. Validation
 * only constrains shape/length; unknown `op_type` values are rejected by the
 * engine as permanent `SYNC_OP_TYPE_UNSUPPORTED` per operations.
 */
export class SyncOperationDto {
  @IsUUID()
  op_id!: string;

  @IsInt()
  device_seq!: number;

  @IsString()
  @MaxLength(64)
  op_type!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  entity_key?: string | null;

  @IsDateString()
  client_ts!: string;

  @IsObject()
  payload!: Record<string, unknown>;
}

export class SyncBatchRequestDto {
  @IsInt()
  protocol_version!: number;

  @IsString()
  @MaxLength(200)
  device_id!: string;

  @IsUUID()
  batch_id!: string;

  @IsDateString()
  sent_at!: string;

  @IsArray()
  @ValidateNested()
  @Type(() => SyncOperationDto)
  operations!: SyncOperationDto[];
}

export class SyncConflictResolveDto {
  @IsOptional()
  @IsIn(['resolved', 'dismissed'])
  status?: 'resolved' | 'dismissed';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
