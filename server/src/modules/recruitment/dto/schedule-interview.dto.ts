import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsOptional,
  IsBoolean,
  IsDateString,
  IsUUID,
  ValidateIf,
} from 'class-validator';
import { IsPhone10 } from '../../../shared/validators/phone.validator.js';
import { InterviewRoundType, RecruitmentDepartment } from '@prisma/client';
import { FitsDbText } from '../../../shared/validators/db-text.validator.js';

/**
 * Schedule an interview. Either link an existing candidate by `candidateId`,
 * or pass the candidate's basic details to create one inline (the "a call came
 * in, they'll come tomorrow" case, before the person is in the pipeline).
 */
export class ScheduleInterviewDto {
  @ApiPropertyOptional({ description: 'Existing candidate ID. Omit to create a candidate inline.' })
  @IsUUID()
  @IsOptional()
  candidateId?: string;

  // --- Inline candidate fields (required only when candidateId is absent) ---
  @ApiPropertyOptional({ example: 'Rohan Deshmukh' })
  @ValidateIf((o) => !o.candidateId)
  @IsString()
  @IsNotEmpty()
  fullName?: string;

  @ApiPropertyOptional({ example: '9823456789' })
  @ValidateIf((o) => !o.candidateId)
  @IsString()
  @IsNotEmpty()
  @IsPhone10()
  phone?: string;

  @ApiPropertyOptional({ example: 'rohan.deshmukh@gmail.com' })
  @ValidateIf((o) => !o.candidateId)
  @IsString()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({ enum: RecruitmentDepartment, example: RecruitmentDepartment.SALES })
  @ValidateIf((o) => !o.candidateId)
  @IsEnum(RecruitmentDepartment)
  @IsOptional()
  department?: RecruitmentDepartment;

  @ApiPropertyOptional({ example: 'Sales Executive' })
  @IsString()
  @IsOptional()
  appliedRole?: string;

  // --- Interview fields ---
  @ApiProperty({ example: '2026-12-15T10:30:00.000Z', description: 'When the candidate is expected.' })
  @IsDateString()
  @IsNotEmpty()
  scheduledAt: string;

  @ApiPropertyOptional({ enum: InterviewRoundType, example: InterviewRoundType.HR_ROUND })
  @IsEnum(InterviewRoundType)
  @IsOptional()
  round?: InterviewRoundType;

  @ApiPropertyOptional({ example: 'PHONE', description: 'WALK_IN | ONLINE_PORTAL | PHONE | OTHER' })
  @IsString()
  @IsOptional()
  mode?: string;

  @ApiPropertyOptional({ example: 'Ananya Sharma' })
  @IsString()
  @IsOptional()
  interviewer?: string;

  @ApiPropertyOptional({ example: 'Candidate called; coming tomorrow morning.' })
  @IsString()
  @IsOptional()
  @FitsDbText('Notes')
  notes?: string;

  @ApiPropertyOptional({
    description:
      "When true, move the candidate's pipeline stage forward to match this interview's round " +
      '(e.g. an MR-round interview moves them into the MR Round column). Only advances an ' +
      'active earlier stage; never overrides a SELECTED or REJECTED candidate.',
  })
  @IsBoolean()
  @IsOptional()
  advanceStage?: boolean;
}
