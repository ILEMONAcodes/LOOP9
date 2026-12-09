import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { MaterialsService } from './materials.service.js';
import { ListMaterialsDto } from './dto/list-materials.dto.js';
import { ConsumeMaterialDto } from './dto/consume-material.dto.js';
import { CreateMaterialDto } from './dto/create-material.dto.js';
import { UpdateMaterialDto } from './dto/update-material.dto.js';
import { StockAdjustmentDto } from './dto/stock-adjustment.dto.js';

// Catalog writes are owner/manager only (MaterialsView role-gates in the UI too).
type ManagerContext = { userId: string; role: string } & { role: 'owner' | 'manager' };

function managerCtx(u: AuthenticatedUser): ManagerContext {
  return { userId: u.sub, role: u.role as ManagerContext['role'] };
}

@Controller('materials') @UseGuards(JwtAuthGuard, RolesGuard)
export class MaterialsController {
  constructor(private readonly materials: MaterialsService) {}
  @Get() @Roles('owner','manager','technician') list(@Query() dto: ListMaterialsDto) { return this.materials.list(dto); }
  @Get('consumption') @Roles('owner','manager','technician') consumption(@CurrentUser() u: AuthenticatedUser, @Query('taskId') taskId?: string, @Query('projectId') projectId?: string) { return this.materials.listConsumption({ userId: u.sub, role: u.role }, { taskId, projectId }); }
  @Get(':id') @Roles('owner','manager','technician') get(@Param('id', ParseUUIDPipe) id: string) { return this.materials.get(id); }
  @Post('consumption') @Roles('owner','manager','technician') consume(@CurrentUser() u: AuthenticatedUser, @Body() dto: ConsumeMaterialDto) { return this.materials.consume({ userId: u.sub, role: u.role }, dto); }

  @Post() @Roles('owner','manager') create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateMaterialDto) { return this.materials.create(managerCtx(u), dto); }
  @Patch(':id') @Roles('owner','manager') update(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMaterialDto) { return this.materials.update(managerCtx(u), id, dto); }
  @Post(':id/stock-adjustments') @Roles('owner','manager') adjustStock(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StockAdjustmentDto) { return this.materials.adjustStock(managerCtx(u), id, dto); }
  @Delete(':id') @Roles('owner','manager') archive(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return this.materials.archive(managerCtx(u), id); }
  @Post(':id/restore') @Roles('owner','manager') restore(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return this.materials.restore(managerCtx(u), id); }
}
