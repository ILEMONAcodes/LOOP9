import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { ChatService } from './chat.service.js';
import { CreateDmDto } from './dto/create-dm.dto.js';
import { SendMessageDto } from './dto/send-message.dto.js';
import { MarkReadDto } from './dto/mark-read.dto.js';
import { AddMemberDto } from './dto/add-member.dto.js';
import { ListMessagesQueryDto } from './dto/list-messages-query.dto.js';

@Controller('chat')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get('rooms')
  listRooms(@CurrentUser() user: AuthenticatedUser) {
    return this.chat.listRooms(user.sub);
  }

  @Get('directory')
  listDirectory(@CurrentUser() user: AuthenticatedUser) {
    return this.chat.listDirectory(user.sub);
  }

  @Get('projects/:projectId/room')
  findProjectRoom(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.chat.findProjectRoom({ userId: user.sub, role: user.role }, projectId);
  }

  @Post('projects/:projectId/scan-join')
  scanJoinProject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.chat.scanJoinProjectRoom({ userId: user.sub }, projectId);
  }

  @Post('projects/:projectId/room')
  createProjectRoom(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.chat.createProjectRoom({ userId: user.sub, role: user.role }, projectId);
  }

  @Put('projects/:projectId/members/:userId')
  setProjectMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.chat.setProjectMember({ userId: user.sub, role: user.role }, projectId, userId, true);
  }

  @Delete('projects/:projectId/members/:userId')
  removeProjectMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.chat.setProjectMember({ userId: user.sub, role: user.role }, projectId, userId, false);
  }

  @Post('dm')
  @HttpCode(HttpStatus.OK)
  createOrGetDm(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDmDto,
  ) {
    return this.chat.createOrGetDm(user.sub, dto.targetUserId, dto.projectId);
  }

  @Get('rooms/:id')
  getRoomDetails(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.chat.getRoomDetails(user.sub, id);
  }

  @Post('rooms/:id/members')
  @HttpCode(HttpStatus.OK)
  addMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddMemberDto,
  ) {
    return this.chat.addMember({ userId: user.sub, role: user.role }, id, dto.userId);
  }

  @Delete('rooms/:id/members/:userId')
  @HttpCode(HttpStatus.OK)
  removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.chat.removeMember({ userId: user.sub, role: user.role }, id, userId);
  }

  @Get('rooms/:id/messages')
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.chat.listMessages(user.sub, id, query.beforeSeq, query.limit);
  }

  @Post('rooms/:id/messages')
  @HttpCode(HttpStatus.CREATED)
  sendMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.chat.sendMessage(user.sub, id, dto);
  }

  @Post('rooms/:id/read')
  @HttpCode(HttpStatus.OK)
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkReadDto,
  ) {
    return this.chat.markRead(user.sub, id, dto.upToSeq);
  }

  @Delete('messages/:id')
  @HttpCode(HttpStatus.OK)
  deleteMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.chat.deleteMessage({ userId: user.sub, role: user.role }, id);
  }
}
