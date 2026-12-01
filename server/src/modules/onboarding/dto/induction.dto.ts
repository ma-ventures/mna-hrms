import { ChapterStatus } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateChapterProgressDto {
  @IsEnum(ChapterStatus)
  status!: ChapterStatus;

  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  progressPercentage?: number;
}
