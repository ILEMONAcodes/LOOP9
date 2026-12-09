import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export type TimeState = 'idle' | 'working' | 'driving' | 'break' | 'stopped';
export type SegmentType = 'work' | 'travel' | 'break';

export class TransitionLocationDto {
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat!: number;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng!: number;
  @Type(() => Number) @IsNumber() @Min(0) accuracyM!: number;
  @IsDateString() capturedAt!: string;
}

export class TransitionDto {
  @IsIn(['working', 'driving', 'break', 'stopped']) toState!: Exclude<TimeState, 'idle'>;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @ValidateNested() @Type(() => TransitionLocationDto) location?: TransitionLocationDto;
}

export class TimeCorrectionDto {
  @IsIn(['adjust_times', 'void', 'insert_segment']) operation!: 'adjust_times' | 'void' | 'insert_segment';
  @IsOptional() @IsUUID() entryId?: string;
  @IsOptional() @IsUUID() shiftId?: string;
  @IsOptional() @IsIn(['work', 'travel', 'break']) type?: SegmentType;
  @IsOptional() @IsUUID() projectId?: string | null;
  @IsOptional() @IsDateString() startedAt?: string;
  @IsOptional() @IsDateString() endedAt?: string | null;
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}
