import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class BiometricSyncDto {
  @ApiPropertyOptional({
    example: false,
    description:
      'Re-upload every day in the lookback window even if its punches did not change (e.g. after adding a missing employee).',
  })
  @IsBoolean()
  @IsOptional()
  force?: boolean;
}
