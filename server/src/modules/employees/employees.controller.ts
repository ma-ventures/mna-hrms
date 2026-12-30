import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../../core/throttle/rate-limit.js';
import type { Request } from 'express';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import { Public } from '../../core/decorators/public.decorator.js';
import { RequirePermissions } from '../../core/decorators/permissions.decorator.js';
import { AppRole, Roles } from '../../core/decorators/roles.decorator.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { CreateEmployeeDto } from './dto/create-employee.dto.js';
import { QueryEmployeesDto } from './dto/query-employees.dto.js';
import { UpdateEmployeeDto } from './dto/update-employee.dto.js';
import { UploadDocumentDto } from './dto/upload-document.dto.js';
import { EmployeesService } from './employees.service.js';

@ApiTags('Employees & Document Vault')
@ApiBearerAuth('JWT-auth')
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get('meta')
  @ApiOperation({ summary: 'List departments and teams for employee directory filters & forms' })
  getDirectoryMeta() {
    return this.employeesService.getDirectoryMeta();
  }

  @Get('next-id')
  @ApiOperation({ summary: 'Get next auto-generated MNAxxxx employee ID' })
  getNextEmployeeId() {
    return this.employeesService.getNextEmployeeId();
  }

  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @RequirePermissions('employees:manage_all')
  @Get('check-id')
  @ApiOperation({ summary: 'Check whether an employee ID is already used, archived employees included' })
  checkEmployeeId(@Query('employeeId') employeeId?: string) {
    return this.employeesService.checkEmployeeId(employeeId);
  }

  @Post('bulk-import')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @ApiOperation({ summary: 'Bulk import employees from parsed Excel/CSV rows' })
  bulkImport(
    @Body()
    body: {
      rows: Array<{
        employeeId?: string;
        fullName: string;
        email?: string;
        phone?: string;
        role?: string;
        department?: string;
        team?: string;
        jobTitle?: string;
        employmentType?: string;
        salary?: number;
        hireDate?: string;
        bankName?: string;
        bankAccountNumber?: string;
        bankIfsc?: string;
      }>;
    },
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.bulkImport(
      body.rows || [],
      user.id,
      user.role,
      this.extractMeta(req),
    );
  }

  @Public()
  @Throttle(RATE_LIMITS.publicLookup)
  @Get('verify-id/:employeeCode')
  @ApiOperation({ summary: 'Publicly verify an employee ID card QR code and record audit log' })
  verifyIdCard(@Param('employeeCode') employeeCode: string, @Req() req: Request) {
    return this.employeesService.verifyIdCard(employeeCode, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Get('me')
  @ApiOperation({ summary: 'Get current user full employee dossier & KYE documents' })
  getMyProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.employeesService.getMyProfile(user.id, user);
  }

  @Get()
  @ApiOperation({ summary: 'List employee directory scoped by role (with salary/KYE confidentiality)' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryEmployeesDto,
  ) {
    return this.employeesService.findAll(user, query);
  }

  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @RequirePermissions('employees:manage_all')
  @Get('generate-password')
  @ApiOperation({ summary: 'Generate a unique 6-digit password not present in the database' })
  generateUniquePassword() {
    return this.employeesService.generateUniquePassword();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get employee dossier by employee ID or user ID' })
  findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.findOne(id, user);
  }

  @Get(':id/qr')
  @ApiOperation({ summary: 'Get digital ID badge & vCard payload for an employee' })
  getQrBadge(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.getQrBadge(id, user);
  }

  @Post(':id/id-card-audit')
  @ApiOperation({ summary: 'Record audit log for Digital or Physical ID Card view/print/download' })
  logIdCardAction(
    @Param('id') id: string,
    @Body() body: { mode?: 'DIGITAL' | 'PHYSICAL'; action?: 'VIEWED' | 'DOWNLOADED' | 'PRINTED' },
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.logIdCardAction(id, body, user, this.extractMeta(req));
  }

  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @RequirePermissions('employees:manage_all')
  @Post()
  @ApiOperation({
    summary:
      'Provision a new employee (creates User, Employee dossier, and initializes annual LeaveBalances)',
  })
  createEmployee(
    @Body() dto: CreateEmployeeDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.createEmployee(dto, actor.id, this.extractMeta(req), actor.role);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update employee dossier (HR/SuperAdmin: all fields; Self: personal contact fields)' })
  updateEmployee(
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.updateEmployee(id, dto, user, this.extractMeta(req));
  }

  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @RequirePermissions('employees:manage_all')
  @Patch(':id/archive')
  @ApiOperation({ summary: 'Soft-archive an employee account (HR Admin / SuperAdmin)' })
  archiveEmployee(
    @Param('id') id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.archiveEmployee(id, actor.id, this.extractMeta(req), actor.role);
  }

  @Post(':id/documents')
  @ApiOperation({ summary: 'Register/upload a KYE document into the employee vault' })
  addDocument(
    @Param('id') id: string,
    @Body() dto: UploadDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.addDocument(id, dto, user, this.extractMeta(req));
  }

  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @Patch(':id/verify-kyc')
  @ApiOperation({ summary: 'Manually mark an employee KYE as verified (HR / SuperAdmin)' })
  verifyManualKyc(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.verifyManualKyc(id, user, this.extractMeta(req));
  }

  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @Patch('documents/:docId/verify')
  @ApiOperation({ summary: 'Verify an employee KYE document (HR / SuperAdmin)' })
  verifyDocument(
    @Param('docId') docId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.verifyDocument(docId, user, this.extractMeta(req));
  }

  @Post(':id/intern-complete-notify')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({ summary: 'Notify Team Lead, HR Admin, and HR Coordinator of internship completion' })
  notifyInternCompleted(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.notifyInternCompleted(id, user.id, this.extractMeta(req));
  }

  @Post(':id/intern-convert')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Convert an intern to full-time employee and record audit log' })
  convertInternToFullTime(
    @Param('id') id: string,
    @Body() body: { jobTitle: string; salary: number },
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.convertInternToFullTime(id, body, user.id, this.extractMeta(req));
  }

  @Post(':id/intern-reject-ppo')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Reject intern PPO, mark inactive for exit/asset collection, and record audit log' })
  rejectInternPpo(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.employeesService.rejectInternPpo(id, body?.reason, user.id, this.extractMeta(req));
  }

  private extractMeta(req: Request): RequestMeta {
    return {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }
}
