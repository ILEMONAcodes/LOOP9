import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { TimeCorrectionDto, TransitionDto } from './dto/time.dto.js';
import { TimeService } from './time.service.js';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class TimeController {
  constructor(private readonly time: TimeService) {}

  @Get('time/state')
  @Roles('owner', 'manager', 'technician')
  getState(@CurrentUser() user: AuthenticatedUser) {
    return this.time.getState(user.sub);
  }

  @Get('time/summary')
  @Roles('owner', 'manager', 'technician')
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query('month') month?: string,
    @Query('userId') userId?: string,
  ) {
    const targetUserId =
      (user.role === 'owner' || user.role === 'manager') && userId ? userId : user.sub;
    return this.time.getSummary(targetUserId, month);
  }

  @Get('time/entries')
  @Roles('owner', 'manager', 'technician')
  getEntries(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: number,
    @Query('userId') userId?: string,
  ) {
    const targetUserId =
      (user.role === 'owner' || user.role === 'manager') && userId ? userId : user.sub;
    return this.time.getEntries(targetUserId, from, to, limit ? Number(limit) : 50);
  }

  @Post('time/transitions')
  @Roles('owner', 'manager', 'technician')
  transition(@CurrentUser() user: AuthenticatedUser, @Body() dto: TransitionDto) {
    return this.time.applyTransition(
      { userId: user.sub, role: user.role },
      { targetUserId: user.sub, toState: dto.toState, projectId: dto.projectId, location: dto.location },
    );
  }

  @Post('time/corrections')
  @Roles('owner', 'manager')
  correct(@Body() dto: TimeCorrectionDto) {
    return this.time.correct(dto);
  }

  @Get('presence')
  @Roles('owner', 'manager')
  getPresence() {
    return this.time.getPresence();
  }
}

