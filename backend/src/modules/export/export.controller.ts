import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CreateExportDto } from './dto/export.dto.js';
import { ExportService } from './export.service.js';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class ExportController {
  constructor(private readonly exports: ExportService) {}

  /** Arch §15 endpoint inventory: POST /exports (202 {id}). */
  @Post('exports')
  @HttpCode(202)
  @Roles('owner', 'manager', 'technician')
  create(@Body() dto: CreateExportDto) {
    return this.exports.create(dto);
  }

  @Get('exports')
  @Roles('owner', 'manager', 'technician')
  list() {
    return this.exports.list();
  }

  @Get('exports/:id')
  @Roles('owner', 'manager', 'technician')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.exports.get(id);
  }

  @Get('exports/:id/download-url')
  @Roles('owner', 'manager', 'technician')
  downloadUrl(@Param('id', ParseUUIDPipe) id: string) {
    return this.exports.downloadUrl(id);
  }

  /** §15 timesheet workflow: generated → employee confirm → manager finalize. */
  @Get('timesheets')
  @Roles('owner', 'manager', 'technician')
  listTimesheets() {
    return this.exports.listTimesheets();
  }

  @Post('timesheets/:id/confirm')
  @HttpCode(200)
  @Roles('owner', 'manager', 'technician')
  confirmTimesheet(@Param('id', ParseUUIDPipe) id: string) {
    return this.exports.confirmTimesheet(id);
  }

  @Post('timesheets/:id/finalize')
  @HttpCode(200)
  @Roles('owner', 'manager')
  finalizeTimesheet(@Param('id', ParseUUIDPipe) id: string) {
    return this.exports.finalizeTimesheet(id);
  }
}
