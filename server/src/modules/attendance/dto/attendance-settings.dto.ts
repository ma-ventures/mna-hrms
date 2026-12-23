import { ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceSourceSetting, WorkOffice } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

export class AttendanceSettingsDto {
  @ApiPropertyOptional({ enum: WorkOffice, nullable: true, description: 'Office the person works from; null clears it (treated as Bengaluru)' })
  @IsEnum(WorkOffice)
  @IsOptional()
  office?: WorkOffice | null;

  @ApiPropertyOptional({
    enum: AttendanceSourceSetting,
    description: 'AUTO: CRM app for Sales and Pune, the machine for everyone else. MACHINE / CRM: always that source.',
  })
  @IsEnum(AttendanceSourceSetting)
  @IsOptional()
  attendanceSource?: AttendanceSourceSetting;
}
