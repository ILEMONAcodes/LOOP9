import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { AdminService } from './admin.service.js';
import {
  AuditQueryDto,
  ClientDto,
  CostRateDto,
  CreateGroupRoomDto,
  CreateUserDto,
  EndAssignmentDto,
  CompanySettingsDto,
  JobTitleDto,
  ListUsersQueryDto,
  ProjectAssignmentDto,
  ProjectDto,
  UpdateClientDto,
  UpdateJobTitleDto,
  UpdateProjectAssignmentDto,
  UpdateProjectDto,
  UpdateUserDto,
  UpdateVehicleDto,
  VehicleAssignmentDto,
  VehicleDto,
} from './dto/admin.dto.js';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** §2: optional server-side filters (role/status, combinable); unchanged when omitted. */
  @Get('users')
  @Roles('owner', 'manager')
  listUsers(@Query() query: ListUsersQueryDto) { return this.admin.listUsers(query); }

  @Post('users')
  @Roles('owner', 'manager')
  createUser(@Body() dto: CreateUserDto) { return this.admin.createUser(dto); }

  @Get('users/:id')
  @Roles('owner', 'manager', 'technician')
  getUser(@Param('id', ParseUUIDPipe) id: string) { return this.admin.getUser(id); }

  @Patch('users/:id')
  @Roles('owner', 'manager')
  updateUser(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto) {
    return this.admin.updateUser(id, dto);
  }

  /** plan.md §3 contract: POST /api/v1/admin/users/:id/approve (owner, manager). */
  @Post('admin/users/:id/approve')
  @Roles('owner', 'manager')
  approveUser(@Param('id', ParseUUIDPipe) id: string) { return this.admin.approveUser(id); }

  @Post('users/:id/deactivate')
  @Roles('owner', 'manager')
  deactivateUser(@Param('id', ParseUUIDPipe) id: string) { return this.admin.deactivateUser(id); }

  @Post('users/:id/reactivate')
  @Roles('owner', 'manager')
  reactivateUser(@Param('id', ParseUUIDPipe) id: string) { return this.admin.reactivateUser(id); }

  @Get('clients')
  @Roles('owner', 'manager', 'technician')
  listClients() { return this.admin.listClients(); }

  @Post('clients')
  @Roles('owner', 'manager')
  createClient(@Body() dto: ClientDto) { return this.admin.createClient(dto); }

  @Get('clients/:id')
  @Roles('owner', 'manager', 'technician')
  getClient(@Param('id', ParseUUIDPipe) id: string) { return this.admin.getClient(id); }

  @Patch('clients/:id')
  @Roles('owner', 'manager')
  updateClient(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateClientDto) {
    return this.admin.updateClient(id, dto);
  }

  @Delete('clients/:id')
  @Roles('owner', 'manager')
  deleteClient(@Param('id', ParseUUIDPipe) id: string) { return this.admin.deleteClient(id); }

  @Get('projects')
  @Roles('owner', 'manager', 'technician')
  listProjects() { return this.admin.listProjects(); }

  @Post('projects')
  @Roles('owner', 'manager')
  createProject(@Body() dto: ProjectDto) { return this.admin.createProject(dto); }

  @Get('projects/:id')
  @Roles('owner', 'manager', 'technician')
  getProject(@Param('id', ParseUUIDPipe) id: string) { return this.admin.getProject(id); }

  @Patch('projects/:id')
  @Roles('owner', 'manager')
  updateProject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProjectDto) {
    return this.admin.updateProject(id, dto);
  }

  @Delete('projects/:id')
  @Roles('owner', 'manager')
  deleteProject(@Param('id', ParseUUIDPipe) id: string) { return this.admin.deleteProject(id); }

  /** §6E: employee assignment history, independent of task assignees. */
  @Get('projects/:projectId/assignments')
  @Roles('owner', 'manager', 'technician')
  listProjectAssignments(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.admin.listProjectAssignments(projectId);
  }

  @Post('projects/:projectId/assignments')
  @Roles('owner', 'manager')
  createProjectAssignment(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ProjectAssignmentDto,
  ) { return this.admin.createProjectAssignment(projectId, dto); }

  @Patch('projects/:projectId/assignments/:assignmentId')
  @Roles('owner', 'manager')
  updateProjectAssignment(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: UpdateProjectAssignmentDto,
  ) { return this.admin.updateProjectAssignment(projectId, assignmentId, dto); }

  @Get('vehicles')
  @Roles('owner', 'manager', 'technician')
  listVehicles() { return this.admin.listVehicles(); }

  @Post('vehicles')
  @Roles('owner')
  createVehicle(@Body() dto: VehicleDto) { return this.admin.createVehicle(dto); }

  @Get('vehicles/:id')
  @Roles('owner', 'manager', 'technician')
  getVehicle(@Param('id', ParseUUIDPipe) id: string) { return this.admin.getVehicle(id); }

  @Patch('vehicles/:id')
  @Roles('owner')
  updateVehicle(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleDto) {
    return this.admin.updateVehicle(id, dto);
  }

  @Delete('vehicles/:id')
  @Roles('owner')
  deleteVehicle(@Param('id', ParseUUIDPipe) id: string) { return this.admin.deleteVehicle(id); }

  @Get('vehicles/:vehicleId/assignments')
  @Roles('owner', 'manager')
  listAssignments(@Param('vehicleId', ParseUUIDPipe) vehicleId: string) {
    return this.admin.listVehicleAssignments(vehicleId);
  }

  @Post('vehicles/:vehicleId/assignments')
  @Roles('owner', 'manager')
  assignVehicle(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Body() dto: VehicleAssignmentDto,
  ) { return this.admin.assignVehicle(vehicleId, dto); }

  @Post('vehicles/:vehicleId/assignments/:assignmentId/end')
  @Roles('owner', 'manager')
  endAssignment(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: EndAssignmentDto,
  ) { return this.admin.endVehicleAssignment(vehicleId, assignmentId, dto.validTo); }

  @Get('users/:userId/cost-rates')
  @Roles('owner')
  listCostRates(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.admin.listCostRates(userId);
  }

  @Post('users/:userId/cost-rates')
  @Roles('owner')
  createCostRate(@Param('userId', ParseUUIDPipe) userId: string, @Body() dto: CostRateDto) {
    return this.admin.createCostRate(userId, dto);
  }

  @Put('users/:userId/cost-rates/:rateId')
  @Roles('owner')
  updateCostRate(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('rateId', ParseUUIDPipe) rateId: string,
    @Body() dto: CostRateDto,
  ) { return this.admin.updateCostRate(userId, rateId, dto); }

  @Get('company/settings')
  @Roles('owner', 'manager')
  getCompanySettings() { return this.admin.getCompanySettings(); }

  @Patch('company/settings')
  @Roles('owner')
  updateCompanySettings(@Body() dto: CompanySettingsDto) {
    return this.admin.updateCompanySettings(dto);
  }

  @Get('audit-log')
  @Roles('owner')
  queryAuditLog(@Query() query: AuditQueryDto) { return this.admin.queryAudit(query); }

  @Post('chat/rooms')
  @Roles('owner', 'manager')
  createGroupRoom(@Body() dto: CreateGroupRoomDto) { return this.admin.createGroupRoom(dto); }

  @Get('admin/job-titles')
  @Roles('owner', 'manager')
  listJobTitles() { return this.admin.listJobTitles(); }

  @Post('admin/job-titles')
  @Roles('owner', 'manager')
  createJobTitle(@Body() dto: JobTitleDto) { return this.admin.createJobTitle(dto); }

  @Patch('admin/job-titles/:id')
  @Roles('owner', 'manager')
  updateJobTitle(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateJobTitleDto) {
    return this.admin.updateJobTitle(id, dto);
  }

  @Delete('admin/job-titles/:id')
  @Roles('owner', 'manager')
  deleteJobTitle(@Param('id', ParseUUIDPipe) id: string) { return this.admin.deleteJobTitle(id); }
}
