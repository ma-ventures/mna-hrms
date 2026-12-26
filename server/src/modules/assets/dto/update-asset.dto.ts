import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { AssetStatus } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional, IsString } from 'class-validator';
import { CreateAssetDto } from './create-asset.dto.js';
import { FitsDbText } from '../../../shared/validators/db-text.validator.js';

export class UpdateAssetDto extends PartialType(CreateAssetDto) {
  @ApiPropertyOptional({ enum: AssetStatus })
  @IsOptional()
  @IsEnum(AssetStatus)
  status?: AssetStatus;

  @ApiPropertyOptional({ example: '2026-12-15' })
  @IsOptional()
  @IsDateString()
  returnedAt?: string;

  @ApiPropertyOptional({ example: 'Returned in good condition with charger' })
  @IsOptional()
  @IsString()
  @FitsDbText('Notes')
  returnNotes?: string;
}
