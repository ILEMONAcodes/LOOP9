import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../../auth/auth.types.js';
import { ListNotificationsDto } from '../dto/list-notifications.dto.js';
import { NotificationsService } from '../services/notifications.service.js';

@Controller('notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @Roles('owner', 'manager', 'technician')
  listNotifications(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListNotificationsDto,
  ) {
    return this.notifications.listNotifications(user.sub, query);
  }

  @Post(':id/read')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  markAsRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.notifications.markAsRead(user.sub, id);
  }

  @Post('read-all')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  markAllAsRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.markAllAsRead(user.sub);
  }
}
