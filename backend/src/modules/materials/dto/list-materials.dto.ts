import { IsBooleanString, IsOptional, IsString } from 'class-validator';

export class ListMaterialsDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsBooleanString() available?: string;
  /** ?archived=true lists soft-deleted catalog entries (admin Archived tab). */
  @IsOptional() @IsBooleanString() archived?: string;
}
