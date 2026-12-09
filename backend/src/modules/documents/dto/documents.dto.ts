import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';

export class CreateFolderDto {
  @IsString()
  @IsNotEmpty()
  @Length(1, 120)
  name!: string;

  @IsOptional()
  @IsUUID()
  parentId?: string | null;
}

export class RenameFolderDto {
  @IsString()
  @IsNotEmpty()
  @Length(1, 120)
  name!: string;
}

export class SendDocumentToClientDto {
  @IsUUID()
  @IsNotEmpty()
  clientId!: string;

  @IsOptional()
  @IsString()
  message?: string;
}

export class RequestDocumentUploadDto {
  @IsString()
  @IsNotEmpty()
  @Length(1, 255)
  name!: string;

  @IsString()
  @IsNotEmpty()
  contentType!: string;

  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @IsOptional()
  @IsUUID()
  folderId?: string | null;
}
