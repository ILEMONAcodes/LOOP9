import { IsNumber, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Stock adjustment: positive delta restocks, negative delta corrects after a
 * physical count. Negative adjustments are clamped by the DB CHECK (`>= 0`) →
 * RESOURCE_CONFLICT (mapped to MATERIAL_STOCK_NEGATIVE semantics).
 */
export class StockAdjustmentDto {
  @IsNumber()
  delta!: number;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  note?: string;
}
