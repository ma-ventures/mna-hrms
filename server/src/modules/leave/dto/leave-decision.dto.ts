import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { FitsDbText } from '../../../shared/validators/db-text.validator.js';

export class LeaveDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'], example: 'APPROVED' })
  @IsIn(['APPROVED', 'REJECTED'])
  decision: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ example: 'Approved, ensure client handoff is covered' })
  @IsString()
  @IsOptional()
  @FitsDbText('Remarks')
  remarks?: string;
}
