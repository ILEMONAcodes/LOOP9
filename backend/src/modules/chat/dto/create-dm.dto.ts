import { IsNotEmpty, IsOptional, IsUUID } from 'class-validator';

export class CreateDmDto {
  @IsUUID()
  @IsNotEmpty()
  targetUserId!: string;

  /** When given, the DM becomes project-scoped (project_direct). Optional so legacy clients keep working. */
  @IsUUID()
  @IsOptional()
  projectId?: string;
}
