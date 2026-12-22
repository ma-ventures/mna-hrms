import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AUDIT_MODULES, type AuditModule } from '../audit-catalog.js';

export const AUDIT_DEFAULT_PAGE_SIZE = 25;
export const AUDIT_MAX_PAGE_SIZE = 100;

export class QueryAuditLogsDto {
  @ApiPropertyOptional({ description: 'Page number (1-indexed)', default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ default: AUDIT_DEFAULT_PAGE_SIZE, maximum: AUDIT_MAX_PAGE_SIZE })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(AUDIT_MAX_PAGE_SIZE)
  @IsOptional()
  pageSize?: number;

  @ApiPropertyOptional({ enum: AUDIT_MODULES })
  @IsIn(AUDIT_MODULES)
  @IsOptional()
  module?: AuditModule;

  @ApiPropertyOptional({ description: 'One action, e.g. PUNCH_IN' })
  @Matches(/^[A-Z0-9_]{2,80}$/)
  @IsOptional()
  action?: string;

  @ApiPropertyOptional({ description: 'Name, email or employee ID of the person who acted or was affected' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ description: 'Only events at or after this time (ISO 8601)' })
  @IsISO8601()
  @IsOptional()
  from?: string;

  @ApiPropertyOptional({ description: 'Only events at or before this time (ISO 8601)' })
  @IsISO8601()
  @IsOptional()
  to?: string;

  @ApiPropertyOptional({
    description:
      'Include routine events (sign-ins, punches, ID card views, automatic jobs) when no module is chosen; a module always includes them',
    default: false,
  })
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  @IsOptional()
  includeRoutine?: boolean;
}
