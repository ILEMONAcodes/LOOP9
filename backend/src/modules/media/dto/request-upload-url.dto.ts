import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export const ALLOWED_MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'application/pdf',
  'video/mp4',
  'video/quicktime',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
] as const;

export const TASK_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
] as const;

export type MediaScope = 'chat' | 'task' | 'profile';

export class RequestUploadUrlDto {
  // Optional for backward compatibility: omitted scope keeps the legacy chat path.
  @IsOptional()
  @IsIn(['chat', 'task', 'profile'], { message: 'scope must be chat, task or profile' })
  scope?: MediaScope;

  @ValidateIf((o) => (o.scope ?? 'chat') === 'chat')
  @IsUUID()
  @IsNotEmpty()
  roomId?: string;

  @ValidateIf((o) => o.scope === 'task')
  @IsUUID()
  @IsNotEmpty()
  taskId?: string;

  @IsString()
  @IsIn(ALLOWED_MEDIA_TYPES, {
    message: `contentType must be one of: ${ALLOWED_MEDIA_TYPES.join(', ')}`,
  })
  contentType!: string;

  @IsInt()
  @Min(1)
  @Max(25 * 1024 * 1024, { message: 'File size must not exceed 25MB' })
  sizeBytes!: number;

  @IsString()
  @IsOptional()
  sha256?: string;

  @IsInt()
  @IsOptional()
  width?: number;

  @IsInt()
  @IsOptional()
  height?: number;
}
