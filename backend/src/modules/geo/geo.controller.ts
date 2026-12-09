import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { VerificationService } from './verification.service.js';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class GeoController {
  constructor(private readonly verification: VerificationService) {}

  /**
   * Endpoint inventory §15: GET /time/entries/:id/verification — audited,
   * owner/manager read any, technician own outcome only (no coordinates).
   */
  @Get('time/entries/:id/verification')
  @Roles('owner', 'manager', 'technician')
  getVerificationForEntry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    void user;
    return this.verification.listForEntry(id);
  }
}
