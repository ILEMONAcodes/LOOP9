import { IsString, MaxLength, MinLength } from 'class-validator';

/** E.164 is validated in the service (422 VALIDATION per plan.md §3). */
export class VerifyPhoneDto {
  @IsString()
  @MinLength(1)
  phone!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(6)
  code!: string;
}
