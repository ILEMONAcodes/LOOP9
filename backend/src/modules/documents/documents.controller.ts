import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { DocumentsService } from './documents.service.js';
import {
  CreateFolderDto,
  RenameFolderDto,
  RequestDocumentUploadDto,
  SendDocumentToClientDto,
} from './dto/documents.dto.js';

@Controller('documents')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get('folders')
  @Roles('owner', 'manager', 'technician')
  folders() {
    return this.documents.folders();
  }

  @Get()
  @Roles('owner', 'manager', 'technician')
  list(@Query('folderId') folderId?: string) {
    return this.documents.list(folderId);
  }

  @Get(':id/download-url')
  @Roles('owner', 'manager', 'technician')
  download(@Param('id', ParseUUIDPipe) id: string) {
    return this.documents.downloadUrl(id);
  }

  @Post(':id/send-to-client')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  sendToClient(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendDocumentToClientDto,
  ) {
    return this.documents.sendToClient({ userId: user.sub, role: user.role }, id, dto);
  }

  @Post('upload-url')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  requestUploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestDocumentUploadDto,
  ) {
    return this.documents.requestUploadUrl({ userId: user.sub, role: user.role }, dto);
  }

  @Post(':id/confirm')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  confirmUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.documents.confirmUpload({ userId: user.sub, role: user.role }, id);
  }

  @Post('folders')
  @Roles('owner', 'manager', 'technician')
  createFolder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateFolderDto,
  ) {
    return this.documents.createFolder(user.sub, body);
  }

  @Patch('folders/:id')
  @Roles('owner', 'manager', 'technician')
  renameFolder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RenameFolderDto,
  ) {
    return this.documents.renameFolder(id, body);
  }

  @Delete('folders/:id')
  @Roles('owner', 'manager', 'technician')
  deleteFolder(@Param('id', ParseUUIDPipe) id: string) {
    return this.documents.deleteFolder(id);
  }

  @Delete(':id')
  @Roles('owner', 'manager', 'technician')
  deleteDocument(@Param('id', ParseUUIDPipe) id: string) {
    return this.documents.deleteDocument(id);
  }
}
