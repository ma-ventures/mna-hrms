import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OffboardingStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { FitsDbText } from '../../../shared/validators/db-text.validator.js';

export class CreateOffboardingDto {
  @ApiPropertyOptional({ description: 'Target Employee ID (HR/Admin can specify; employees default to self)' })
  @IsString()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional({ example: '2026-11-28' })
  @IsDateString()
  @IsOptional()
  resignationDate?: string;

  @ApiProperty({ example: 'Pursuing higher studies / career growth opportunity' })
  @IsString()
  @IsNotEmpty()
  @FitsDbText('Reason')
  reason: string;

  @ApiPropertyOptional({ example: 'All active client accounts documented for handover.' })
  @IsString()
  @IsOptional()
  @FitsDbText('Handover notes')
  handoverNotes?: string;
}

export class TerminateEmployeeDto {
  @ApiProperty({ description: 'Target Employee ID or User ID to terminate immediately' })
  @IsString()
  @IsNotEmpty()
  employeeId: string;

  @ApiPropertyOptional({ example: '2026-11-28' })
  @IsDateString()
  @IsOptional()
  effectiveDate?: string;

  @ApiProperty({ example: 'Performance / disciplinary policy violation' })
  @IsString()
  @IsNotEmpty()
  @FitsDbText('Reason')
  reason: string;
}

export class ApproveOffboardingDto {
  @ApiPropertyOptional({ description: 'Optional override Last Working Day for early release / buyout' })
  @IsDateString()
  @IsOptional()
  lastWorkingDay?: string;

  @ApiPropertyOptional({ example: 'Early release approved by Management.' })
  @IsString()
  @IsOptional()
  @FitsDbText('Remarks')
  earlyReleaseRemarks?: string;
}

export enum NocCheckpointType {
  ASSETS = 'ASSETS',
  EXPERIENCE_LETTER = 'EXPERIENCE_LETTER',
}

export enum NocClearanceStatus {
  PENDING = 'PENDING',
  CLEARED = 'CLEARED',
}

export class UpdateNocDto {
  @ApiProperty({ enum: NocCheckpointType })
  @IsEnum(NocCheckpointType)
  checkpoint: NocCheckpointType;

  @ApiProperty({ enum: NocClearanceStatus })
  @IsEnum(NocClearanceStatus)
  status: NocClearanceStatus;

  @ApiPropertyOptional({ example: 'Laptop, ID card, and CRM devices returned.' })
  @IsString()
  @IsOptional()
  @FitsDbText('Remarks')
  remarks?: string;

  @ApiPropertyOptional({ description: 'Asset IDs manually checked/verified by HR before clearing Assets NOC' })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  verifiedAssetIds?: string[];
}

export const OFFBOARDING_VIEWS = ['mine', 'others'] as const;
export type OffboardingView = (typeof OFFBOARDING_VIEWS)[number];

export class QueryOffboardingDto {
  @ApiPropertyOptional({ enum: OffboardingStatus })
  @IsEnum(OffboardingStatus)
  @IsOptional()
  status?: OffboardingStatus;

  @ApiPropertyOptional({
    enum: OFFBOARDING_VIEWS,
    description:
      "'mine': only my own; 'others': leave out my own (a Team Lead's view). Can only narrow the result.",
  })
  @IsIn(OFFBOARDING_VIEWS)
  @IsOptional()
  view?: OffboardingView;

  @ApiPropertyOptional({ description: 'Page number (1-indexed). With page or limit the answer is one page.' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page', maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;
}
