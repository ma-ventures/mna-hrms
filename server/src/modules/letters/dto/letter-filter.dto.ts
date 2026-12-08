import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsEnum, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { LetterType, LetterStatus } from '@prisma/client';

export class LetterFilterDto {
  @ApiPropertyOptional({ enum: LetterType })
  @IsEnum(LetterType)
  @IsOptional()
  letterType?: LetterType;

  @ApiPropertyOptional({ enum: LetterStatus })
  @IsEnum(LetterStatus)
  @IsOptional()
  status?: LetterStatus;

  @ApiPropertyOptional({ description: 'Search by recipient name, email, or ref number' })
  @IsString()
  @IsOptional()
  search?: string;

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
