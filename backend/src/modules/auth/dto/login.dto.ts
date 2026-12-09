import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';

/** phone|email xor; E.164 validated in the service (422 VALIDATION per plan.md §3). */
export class LoginDto {
  @IsEmail()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  @MinLength(1)
  phone?: string;

  @IsString()
  @MinLength(1)
  password!: string;
}
