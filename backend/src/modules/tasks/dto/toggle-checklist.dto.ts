import { IsBoolean } from 'class-validator';

export class ToggleChecklistDto {
  @IsBoolean()
  isDone!: boolean;
}
