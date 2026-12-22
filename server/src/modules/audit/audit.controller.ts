import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppRole, Roles } from '../../core/decorators/roles.decorator.js';
import { AuditService } from './audit.service.js';
import { QueryAuditLogsDto } from './dto/query-audit-logs.dto.js';
import { AUDIT_MODULES, type AuditModule } from './audit-catalog.js';

/**
 * Read-only by design: the audit trail has no update or delete route.
 * Restricted by role, not by permission, so it cannot be granted to the
 * roles whose actions it records.
 */
@ApiTags('Audit Logs')
@ApiBearerAuth('JWT-auth')
@Roles(AppRole.SUPER_ADMIN)
@Controller('audit')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get('logs')
  @ApiOperation({ summary: 'List audit log entries, newest first (SuperAdmin only)' })
  findLogs(@Query() query: QueryAuditLogsDto) {
    return this.auditService.findLogs(query);
  }

  @Get('actions')
  @ApiOperation({ summary: 'Actions recorded so far, optionally in one module (SuperAdmin only)' })
  listActions(@Query('module') module?: string) {
    if (module && !(AUDIT_MODULES as readonly string[]).includes(module)) {
      throw new BadRequestException('Unknown module');
    }
    return this.auditService.listActions(module as AuditModule | undefined);
  }

  @Get('logs/:id')
  @ApiOperation({ summary: 'Get one audit log entry with its before/after values (SuperAdmin only)' })
  findLogById(@Param('id', ParseUUIDPipe) id: string) {
    return this.auditService.findLogById(id);
  }
}
