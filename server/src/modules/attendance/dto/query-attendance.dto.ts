import { ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class QueryAttendanceDto {
  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsDateString()
  @IsOptional()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsDateString()
  @IsOptional()
  endDate?: string;

  @ApiPropertyOptional({ enum: AttendanceStatus })
  @IsEnum(AttendanceStatus)
  @IsOptional()
  status?: AttendanceStatus;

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
    description:
      "Only the signed-in user's own records, whatever their role (e.g. an HR user's personal dashboard). Can only narrow the result.",
  })
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  mine?: boolean;

  @ApiPropertyOptional({
    description:
      "Leave out the signed-in user's own records (a Team Lead's team view). Can only narrow the result.",
  })
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  team?: boolean;

  @ApiPropertyOptional({
    description: 'Daily summary only: count just staff whose employee ID starts with this prefix (e.g. MNA, real staff on the live site).',
  })
  @IsString()
  @IsOptional()
  employeeIdPrefix?: string;

  @ApiPropertyOptional({ description: "Only this person's records (within what the signed-in user may see)." })
  @IsString()
  @IsOptional()
  userId?: string;
}
