import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const PAYSLIP_DEFAULT_PAGE_SIZE = 25;
export const PAYSLIP_MAX_PAGE_SIZE = 100;

export class QueryPayrollRunDto {
  @ApiPropertyOptional({ description: 'Page of payslips (1-indexed)', default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ default: PAYSLIP_DEFAULT_PAGE_SIZE, maximum: PAYSLIP_MAX_PAGE_SIZE })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAYSLIP_MAX_PAGE_SIZE)
  @IsOptional()
  pageSize?: number;

  @ApiPropertyOptional({ description: 'Employee name, employee ID or job title' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;
}
