import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AssetType } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsPhone10 } from '../../../shared/validators/phone.validator.js';

export class CreateAssetDto {
  @ApiPropertyOptional({ enum: AssetType, default: AssetType.LAPTOP })
  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @ApiProperty({ example: 'Dell' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  laptopBrand: string;

  @ApiProperty({ example: 'Latitude 5430' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  model: string;

  @ApiProperty({ example: 'DL5430-998811' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  serialNumber: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  chargerReceived?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  mouseReceived?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  keyboardReceived?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  simCardReceived?: boolean;

  @ApiPropertyOptional({ example: '8991450012345678901' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  simCardNumber?: string;

  // Optional immediate assignment fields
  @ApiPropertyOptional({ example: '2026-11-28' })
  @IsOptional()
  @IsDateString()
  reportDate?: string;

  @ApiPropertyOptional({ description: 'Linked User ID if selected from directory' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiPropertyOptional({ example: 'Priya Menon' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  employeeName?: string;

  @ApiPropertyOptional({ example: 'EMP-005' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  employeeCode?: string;

  @ApiPropertyOptional({ example: 'Sales' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({ example: 'Senior Sales Executive' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string;

  @ApiPropertyOptional({ example: '9876543210' })
  @IsOptional()
  @IsString()
  @IsPhone10()
  contactNumber?: string;

  @ApiPropertyOptional({ example: '2026-11-28T10:30:00' })
  @IsOptional()
  @IsDateString()
  collectedAt?: string;

  @ApiPropertyOptional({ example: 'Priya Menon' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  employeeSignature?: string;

  @ApiPropertyOptional({ example: '2026-11-28' })
  @IsOptional()
  @IsDateString()
  employeeSignedDate?: string;

  @ApiPropertyOptional({ example: 'Ananya Sharma' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  authorizedRepresentative?: string;

  @ApiPropertyOptional({ example: '2026-11-28' })
  @IsOptional()
  @IsDateString()
  authorizedSignedDate?: string;
}
