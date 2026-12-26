import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { FitsDbText } from '../../../shared/validators/db-text.validator.js';

export class UpdateRoleDto {
  @ApiPropertyOptional({ example: 'Senior Finance Manager' })
  @IsString()
  @IsOptional()
  displayName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @FitsDbText('Description')
  description?: string;
}
