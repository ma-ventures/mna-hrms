import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { FitsDbText } from '../../../shared/validators/db-text.validator.js';

export class UpsertOrgUnitDto {
  @ApiProperty({ example: 'Sales' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @FitsDbText('Description')
  description?: string;
}
