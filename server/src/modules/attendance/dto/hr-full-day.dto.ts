import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsDateString, IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

/** HR counts a day as a full day for several people at once (e.g. the office closed early). */
export class HrFullDayDto {
  @ApiProperty({ example: '2026-12-09' })
  @IsDateString()
  attendanceDate: string;

  @ApiProperty({ type: [String], description: 'The people to mark, from GET /attendance/hr-full-day' })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  userIds: string[];

  @ApiProperty({ example: 'Office closed early' })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(170)
  reason: string;
}
