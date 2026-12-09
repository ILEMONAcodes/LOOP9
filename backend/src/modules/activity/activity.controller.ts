import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { ActivityLogService } from './activity-log.service.js';
import { ActivityQueryDto } from './dto/activity.dto.js';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class ActivityController {
  constructor(private readonly activity: ActivityLogService) {}

  /** Admin panel "Activity" view: server errors and info events (O/M). */
  @Get('activity-log')
  @Roles('owner', 'manager')
  queryActivity(@Query() query: ActivityQueryDto) {
    return this.activity.query(query);
  }
}
