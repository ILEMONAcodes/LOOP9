import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { LeaveService } from './leave.service.js';
import { CreateLeaveRequestDto } from './dto/create-leave-request.dto.js';
import { DecideLeaveDto } from './dto/decide-leave.dto.js';
import { ListLeaveRequestsDto } from './dto/list-leave-requests.dto.js';
import { LeaveCalendarDto } from './dto/leave-calendar.dto.js';

@Controller('leave')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LeaveController {
  constructor(private readonly leaveService: LeaveService) {}

  @Post('requests')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.CREATED)
  createRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLeaveRequestDto,
  ) {
    return this.leaveService.createRequest(
      { userId: user.sub, role: user.role },
      dto,
    );
  }

  @Get('requests')
  @Roles('owner', 'manager', 'technician')
  listRequests(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListLeaveRequestsDto,
  ) {
    return this.leaveService.listRequests(
      { userId: user.sub, role: user.role },
      query,
    );
  }

  @Get('requests/:id')
  @Roles('owner', 'manager', 'technician')
  getRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.leaveService.getRequest(
      { userId: user.sub, role: user.role },
      id,
    );
  }

  @Post('requests/:id/approve')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  approveRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideLeaveDto,
  ) {
    return this.leaveService.approveRequest(
      { userId: user.sub, role: user.role },
      id,
      dto,
    );
  }

  @Post('requests/:id/reject')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  rejectRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideLeaveDto,
  ) {
    return this.leaveService.rejectRequest(
      { userId: user.sub, role: user.role },
      id,
      dto,
    );
  }

  @Post('requests/:id/cancel')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  cancelRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.leaveService.cancelRequest(
      { userId: user.sub, role: user.role },
      id,
    );
  }

  @Get('balances/me')
  @Roles('owner', 'manager', 'technician')
  getMyBalances(
    @CurrentUser() user: AuthenticatedUser,
    @Query('year') year?: number,
  ) {
    return this.leaveService.getBalances(
      { userId: user.sub, role: user.role },
      user.sub,
      year ? Number(year) : undefined,
    );
  }

  @Get('calendar')
  @Roles('owner', 'manager', 'technician')
  getCalendar(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveCalendarDto,
  ) {
    return this.leaveService.getCalendar(
      { userId: user.sub, role: user.role },
      query,
    );
  }
}
