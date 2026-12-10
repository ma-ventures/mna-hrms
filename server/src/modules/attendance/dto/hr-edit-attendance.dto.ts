import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** HR corrects one employee's in and/or out time for a day. */
export class HrEditAttendanceDto {
  @ApiProperty({ description: 'The employee whose day is corrected' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiProperty({ example: '2026-12-09' })
  @IsDateString()
  attendanceDate: string;

  @ApiPropertyOptional({ example: '2026-12-09T04:00:00.000Z', description: 'Corrected in time (ISO). Omit to keep the recorded one.' })
  @IsDateString()
  @IsOptional()
  inTime?: string;

  @ApiPropertyOptional({ example: '2026-12-09T13:00:00.000Z', description: 'Corrected out time (ISO). Omit to keep the recorded one.' })
  @IsDateString()
  @IsOptional()
  outTime?: string;

  @ApiProperty({ example: 'Forgot to punch in; confirmed by team lead' })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(170)
  reason: string;
}
