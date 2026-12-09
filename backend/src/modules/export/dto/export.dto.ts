import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';

export class CreateExportDto {
  @IsIn(['datev_lodas', 'datev_lug', 'timesheet_pdf', 'jobcost_csv'])
  type!: 'datev_lodas' | 'datev_lug' | 'timesheet_pdf' | 'jobcost_csv';

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'periodStart must be YYYY-MM-DD (company-local date)' })
  periodStart!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'periodEnd must be YYYY-MM-DD (company-local date)' })
  periodEnd!: string;

  @IsOptional() @IsUUID() userId?: string | null;

  @IsOptional() @IsBoolean() includeIncomplete?: boolean | null;

  @IsOptional() @IsBoolean() force?: boolean | null;
}
