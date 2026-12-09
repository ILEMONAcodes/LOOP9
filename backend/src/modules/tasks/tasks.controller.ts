import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CreateChecklistItemDto, CreateTaskDto } from './dto/create-task.dto.js';
import { UpdateTaskDto } from './dto/update-task.dto.js';
import { AssignTaskDto } from './dto/assign-task.dto.js';
import { ChangeStatusDto } from './dto/change-status.dto.js';
import { ToggleChecklistDto } from './dto/toggle-checklist.dto.js';
import { ListTasksDto } from './dto/list-tasks.dto.js';
import { TasksService } from './tasks.service.js';

@Controller('tasks')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Post()
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.CREATED)
  createTask(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTaskDto,
  ) {
    return this.tasks.createTask({ userId: user.sub, role: user.role }, dto);
  }

  @Get('mine')
  @Roles('owner', 'manager', 'technician')
  getMyTasks(@CurrentUser() user: AuthenticatedUser) {
    return this.tasks.getMyTasks({ userId: user.sub, role: user.role });
  }

  @Get()
  @Roles('owner', 'manager', 'technician')
  listTasks(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListTasksDto,
  ) {
    return this.tasks.listTasks({ userId: user.sub, role: user.role }, query);
  }

  @Get(':id')
  @Roles('owner', 'manager', 'technician')
  getTask(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.tasks.getTask({ userId: user.sub, role: user.role }, id);
  }

  @Patch(':id')
  @Roles('owner', 'manager')
  updateTask(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasks.updateTask({ userId: user.sub, role: user.role }, id, dto);
  }

  @Post(':id/assign')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  assignTask(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignTaskDto,
  ) {
    return this.tasks.assignTask(
      { userId: user.sub, role: user.role },
      id,
      dto.assigneeId,
      dto.expectedVersion,
    );
  }

  @Post(':id/status')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  changeStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeStatusDto,
  ) {
    return this.tasks.changeStatus(
      { userId: user.sub, role: user.role },
      {
        taskId: id,
        toStatus: dto.toStatus,
        expectedVersion: dto.expectedVersion,
        via: 'online',
      },
    );
  }

  @Patch(':id/checklist/:itemId')
  @Roles('owner', 'manager', 'technician')
  @HttpCode(HttpStatus.OK)
  toggleChecklist(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: ToggleChecklistDto,
  ) {
    return this.tasks.toggleChecklist(
      { userId: user.sub, role: user.role },
      { taskId: id, itemId, isDone: dto.isDone, via: 'online' },
    );
  }

  @Post(':id/checklist')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.CREATED)
  addChecklistItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateChecklistItemDto,
  ) {
    return this.tasks.addChecklistItem({ userId: user.sub, role: user.role }, id, dto);
  }

  @Delete(':id/checklist/:itemId')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteChecklistItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ): Promise<void> {
    await this.tasks.deleteChecklistItem({ userId: user.sub, role: user.role }, id, itemId);
  }
}
