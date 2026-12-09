import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { SyncBatchEngine } from './sync.engine.js';
import { SyncService } from './sync.service.js';
import {
  SyncBatchRequestDto,
  SyncConflictResolveDto,
} from './dto/sync.dto.js';
import type { SyncBatchRequest } from './sync.contracts.js';

/**
 * Sync controller (ARCHITECTURE.md §7, §15): `POST /sync/batch` (technicians,
 * managers, owners — the offline client), `GET /sync/ops/:op_id` (own),
 * `GET /sync/conflicts` and `POST /sync/conflicts/:id/resolve` (M,O per the
 * permission matrix). Rate limiting 30/min/device depends on a throttling
 * infrastructure not yet present in this codebase (reported as a gap).
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class SyncController {
  constructor(
    private readonly engine: SyncBatchEngine,
    private readonly sync: SyncService,
  ) {}

  @Post('sync/batch')
  @HttpCode(200)
  @Roles('owner', 'manager', 'technician')
  batch(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SyncBatchRequestDto,
  ): Promise<import('./sync.contracts.js').SyncBatchResponse> {
    const request = {
      protocol_version: dto.protocol_version,
      device_id: dto.device_id,
      batch_id: dto.batch_id,
      sent_at: dto.sent_at,
      operations: dto.operations as unknown as SyncBatchRequest['operations'],
    };
    return this.engine.processBatch(
      { sub: user.sub, role: user.role },
      request,
    );
  }

  @Get('sync/ops/:op_id')
  @Roles('owner', 'manager', 'technician')
  getOperation(@Param('op_id', ParseUUIDPipe) opId: string) {
    return this.sync.getOperation(opId);
  }

  @Get('sync/conflicts')
  @Roles('owner', 'manager')
  listConflicts(@Query('status') status?: string) {
    return this.sync.listConflicts(status);
  }

  @Post('sync/conflicts/:id/resolve')
  @Roles('owner', 'manager')
  resolveConflict(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SyncConflictResolveDto,
  ) {
    return this.sync.resolveConflict(id, dto.status ?? 'resolved', dto.note);
  }
}
