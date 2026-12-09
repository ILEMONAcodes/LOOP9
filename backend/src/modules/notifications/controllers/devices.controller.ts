import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../../auth/auth.types.js';
import { RegisterDeviceDto } from '../dto/register-device.dto.js';
import { DevicesService } from '../services/devices.service.js';

@Controller('devices')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Post()
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  registerDevice(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterDeviceDto,
  ) {
    return this.devices.registerDevice(user.sub, dto);
  }

  @Delete(':id')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  deactivateDevice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.devices.deactivateDevice(user.sub, id);
  }
}
