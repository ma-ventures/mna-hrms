import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsEnum, IsOptional, IsDateString } from 'class-validator';
import { InterviewRoundType, InterviewStatus } from '@prisma/client';

/** Reschedule an interview or change its status (arrived / no-show / done / cancelled). */
export class UpdateInterviewDto {
  @ApiPropertyOptional({ example: '2026-12-16T11:00:00.000Z', description: 'New scheduled time.' })
  @IsDateString()
  @IsOptional()
  scheduledAt?: string;

  @ApiPropertyOptional({ enum: InterviewStatus })
  @IsEnum(InterviewStatus)
  @IsOptional()
  status?: InterviewStatus;

  @ApiPropertyOptional({ enum: InterviewRoundType })
  @IsEnum(InterviewRoundType)
  @IsOptional()
  round?: InterviewRoundType;

  @ApiPropertyOptional({ example: 'ONLINE_PORTAL' })
  @IsString()
  @IsOptional()
  mode?: string;

  @ApiPropertyOptional({ example: 'Ananya Sharma' })
  @IsString()
  @IsOptional()
  interviewer?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;
}
