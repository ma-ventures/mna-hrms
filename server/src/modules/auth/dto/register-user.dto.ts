import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { IsPhone10 } from '../../../shared/validators/phone.validator.js';
import { AppRole } from '../../../core/decorators/roles.decorator.js';

export class RegisterUserDto {
  @ApiProperty({ example: 'EMP-001' })
  @IsString()
  @IsNotEmpty()
  employeeId: string;

  @ApiProperty({ example: 'dhinesh@markanthony.in' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'Dhinesh Kumar' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: '1234', minLength: 4 })
  @IsString()
  @MinLength(4)
  password: string;

  @ApiPropertyOptional({ enum: AppRole, default: AppRole.EMPLOYEE })
  @IsEnum(AppRole)
  @IsOptional()
  role?: AppRole;

  @ApiPropertyOptional({ example: '9876543210' })
  @IsString()
  @IsOptional()
  @IsPhone10()
  phone?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  teamId?: string;
}
