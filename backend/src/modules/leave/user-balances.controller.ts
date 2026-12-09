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
import { AdjustBalanceDto } from './dto/adjust-balance.dto.js';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UserBalancesController {
  constructor(private readonly leaveService: LeaveService) {}

  @Get(':id/leave-balances')
  @Roles('owner', 'manager', 'technician')
  getUserBalances(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('year') year?: number,
  ) {
    return this.leaveService.getBalances(
      { userId: user.sub, role: user.role },
      id,
      year ? Number(year) : undefined,
    );
  }

  @Post(':id/leave-balances/adjustments')
  @Roles('owner')
  @HttpCode(HttpStatus.OK)
  adjustBalance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustBalanceDto,
  ) {
    return this.leaveService.adjustBalance(
      { userId: user.sub, role: user.role },
      id,
      dto,
    );
  }
}
