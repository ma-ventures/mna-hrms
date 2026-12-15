import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { RecruitmentDepartment, CandidateRecruitmentStatus } from '@prisma/client';

export class CandidateFilterDto {
  @ApiPropertyOptional({ enum: RecruitmentDepartment })
  @IsEnum(RecruitmentDepartment)
  @IsOptional()
  department?: RecruitmentDepartment;

  @ApiPropertyOptional({ enum: CandidateRecruitmentStatus })
  @IsEnum(CandidateRecruitmentStatus)
  @IsOptional()
  status?: CandidateRecruitmentStatus;

  @ApiPropertyOptional({ example: '2026-11-25', description: 'Filter candidates by visit date' })
  @IsString()
  @IsOptional()
  visitDate?: string;

  @ApiPropertyOptional({ example: 'Rohan' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter candidates by assigned team leader user ID' })
  @IsString()
  @IsOptional()
  teamLeaderId?: string;

  @ApiPropertyOptional({ description: 'Filter candidates by assigned team leader name' })
  @IsString()
  @IsOptional()
  teamLeaderName?: string;

  @ApiPropertyOptional({
    description: 'Leave out walk-ins whose interview was cancelled (still at Walk-In Registered)',
  })
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  hideCancelled?: boolean;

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
}
