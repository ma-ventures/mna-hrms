import { ApiPropertyOptional } from '@nestjs/swagger';
import { LeaveStatus, LeaveType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export const LEAVE_MAX_PAGE_SIZE = 100;
export const LEAVE_VIEWS = ['mine', 'others'] as const;
export type LeaveView = (typeof LEAVE_VIEWS)[number];

export class QueryLeaveDto {
  @ApiPropertyOptional({ enum: LeaveStatus })
  @IsEnum(LeaveStatus)
  @IsOptional()
  status?: LeaveStatus;

  @ApiPropertyOptional({ enum: LeaveType })
  @IsEnum(LeaveType)
  @IsOptional()
  leaveType?: LeaveType;

  @ApiPropertyOptional({ example: 2026 })
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  @IsOptional()
  year?: number;

  @ApiPropertyOptional({
    enum: LEAVE_VIEWS,
    description:
      "'mine': only my own requests; 'others': leave out my own (a Team Lead's queue). Can only narrow the result.",
  })
  @IsIn(LEAVE_VIEWS)
  @IsOptional()
  view?: LeaveView;

  @ApiPropertyOptional({ description: 'Only PENDING and APPROVED requests (leave that holds days)' })
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  booked?: boolean;

  @ApiPropertyOptional({ description: 'Page number (1-indexed). With page or limit the answer is one page.' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page', maximum: LEAVE_MAX_PAGE_SIZE })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LEAVE_MAX_PAGE_SIZE)
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional({
    description: 'Return the page that holds this request (a notification link), instead of `page`',
  })
  @IsUUID()
  @IsOptional()
  focusId?: string;
}
