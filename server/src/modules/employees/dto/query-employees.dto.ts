import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';

export const EMPLOYEE_SORTS = ['default', 'name_asc', 'name_desc', 'empId_asc', 'empId_desc'] as const;
export type EmployeeSort = (typeof EMPLOYEE_SORTS)[number];

export class QueryEmployeesDto {
  @ApiPropertyOptional({ description: 'Search by name, email, or employeeId' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  teamId?: string;

  @ApiPropertyOptional({
    description: 'Filter by employment status: ACTIVE (default, includes ON_NOTICE), ON_NOTICE, INACTIVE, or ALL',
  })
  @IsString()
  @IsOptional()
  employmentStatus?: string;

  @ApiPropertyOptional({ description: 'Page number (1-indexed)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional({
    description: "'1': only real employees (IDs starting MNA), hiding test and demo accounts",
  })
  @IsString()
  @IsOptional()
  realOnly?: string;

  @ApiPropertyOptional({
    enum: EMPLOYEE_SORTS,
    description: 'Order of the whole list before it is cut into pages. Employee ID sorts by its number.',
  })
  @IsIn(EMPLOYEE_SORTS)
  @IsOptional()
  sortBy?: EmployeeSort;
}
