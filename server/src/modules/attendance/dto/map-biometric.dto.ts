import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class MapBiometricDto {
  @ApiProperty({ description: 'HRMS user id of the employee this device number belongs to' })
  @IsString()
  @IsNotEmpty()
  userId: string;
}
