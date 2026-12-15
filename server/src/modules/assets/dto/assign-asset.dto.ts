import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsPhone10 } from '../../../shared/validators/phone.validator.js';

export class AssignAssetDto {
  @ApiProperty({ example: '2026-11-28' })
  @IsDateString()
  reportDate: string;

  @ApiPropertyOptional({ description: 'Linked User ID if selected from directory' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({ example: 'Priya Menon' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  employeeName: string;

  @ApiProperty({ example: 'EMP-005' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  employeeCode: string;

  @ApiProperty({ example: 'Sales' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  department: string;

  @ApiProperty({ example: 'Senior Sales Executive' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  designation: string;

  @ApiProperty({ example: '9876543210' })
  @IsString()
  @IsNotEmpty()
  @IsPhone10()
  contactNumber: string;

  @ApiProperty({ example: '2026-11-28T10:30:00' })
  @IsDateString()
  collectedAt: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  chargerReceived?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  mouseReceived?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  keyboardReceived?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  simCardReceived?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  simCardNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  employeeSignature?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  employeeSignedDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  authorizedRepresentative?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  authorizedSignedDate?: string;
}
