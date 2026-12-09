import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { RequestUploadUrlDto } from './dto/request-upload-url.dto.js';
import { MediaService } from './media.service.js';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('upload-url')
  @HttpCode(HttpStatus.OK)
  requestUploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestUploadUrlDto,
  ) {
    return this.media.requestUploadUrl({ userId: user.sub, role: user.role }, dto);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  confirmUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.confirmUpload({ userId: user.sub, role: user.role }, id);
  }

  // Declared before the :id route so query-style lists never collide with it.
  @Get('task/:taskId')
  listTaskAttachments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('taskId', ParseUUIDPipe) taskId: string,
  ) {
    return this.media.listTaskAttachments({ userId: user.sub, role: user.role }, taskId);
  }

  @Get(':id')
  getMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.getMedia({ userId: user.sub, role: user.role }, id);
  }
}
