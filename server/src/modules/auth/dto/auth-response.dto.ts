import { ApiProperty } from '@nestjs/swagger';
import { AppRole } from '../../../core/decorators/roles.decorator.js';

export class AuthUserViewDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  employeeId: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: AppRole })
  role: AppRole;

  @ApiProperty({ type: [String], description: 'Dynamic permissions assigned to the user role' })
  permissions: string[];

  @ApiProperty({ required: false, description: 'True when employee is in 7-day post-offboarding download-only window' })
  isOffboardedGraceAccess?: boolean;

  @ApiProperty({ required: false, description: 'True only in the login response of the very first sign-in' })
  firstLogin?: boolean;

  @ApiProperty({
    required: false,
    description: 'True while the user has an induction under way and not finished; the portal then opens only the induction',
  })
  inductionPending?: boolean;

  @ApiProperty({
    required: false,
    description: "True once a Super Admin completed the user's induction for them, until they have seen the completion screen",
  })
  inductionCompletionUnseen?: boolean;

  @ApiProperty({ required: false, nullable: true, description: 'Profile photo (https URL or small data URL)' })
  photoUrl?: string | null;
}

export class AuthTokensResponseDto {
  @ApiProperty()
  accessToken: string;

  @ApiProperty()
  refreshToken: string;

  @ApiProperty({ type: AuthUserViewDto })
  user: AuthUserViewDto;
}
