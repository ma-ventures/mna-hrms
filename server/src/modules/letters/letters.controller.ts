import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import { AppRole, Roles } from '../../core/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { LettersService, type RequestMeta } from './letters.service.js';
import { CreateLetterDto } from './dto/create-letter.dto.js';
import { LetterFilterDto } from './dto/letter-filter.dto.js';
import { SendLetterEmailDto } from './dto/send-email.dto.js';

@ApiTags('Official Letters & Document Releasing')
@ApiBearerAuth('JWT-auth')
@Controller('letters')
export class LettersController {
  constructor(private readonly lettersService: LettersService) {}

  @Post()
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Create and issue a new official corporate letter' })
  @ApiResponse({ status: 201, description: 'Letter created with audit log.' })
  async createLetter(
    @Body() dto: CreateLetterDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.lettersService.createLetter(dto, actor.id, this.extractMeta(req));
  }

  @Get()
  @Roles(
    AppRole.SUPER_ADMIN,
    AppRole.HR_ADMIN,
    AppRole.HR_COORDINATOR,
    AppRole.TEAM_LEADER,
    AppRole.EMPLOYEE,
  )
  @ApiOperation({ summary: 'List all issued official letters' })
  @ApiResponse({ status: 200, description: 'List of letters retrieved.' })
  async getLetters(
    @Query() filter: LetterFilterDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.lettersService.getLetters(filter, actor);
  }

  @Get(':id')
  @Roles(
    AppRole.SUPER_ADMIN,
    AppRole.HR_ADMIN,
    AppRole.HR_COORDINATOR,
    AppRole.TEAM_LEADER,
    AppRole.EMPLOYEE,
  )
  @ApiOperation({ summary: 'Get details of an official letter by ID' })
  @ApiResponse({ status: 200, description: 'Letter retrieved.' })
  async getLetterById(
    @Param('id') id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.lettersService.getLetterById(id, actor);
  }

  @Post(':id/send-email')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Dispatch formal offer letter email directly to candidate via configured SMTP' })
  @ApiResponse({ status: 200, description: 'Email sent successfully via SMTP.' })
  async sendLetterEmail(
    @Param('id') id: string,
    @Body() dto: SendLetterEmailDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.lettersService.sendLetterEmail(id, dto, actor.id, this.extractMeta(req));
  }

  @Post(':id/action')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Record letter action (DOWNLOADED, PRINTED, EMAILED) for audit trace' })
  @ApiResponse({ status: 200, description: 'Action recorded in audit log.' })
  async logAction(
    @Param('id') id: string,
    @Body('action') action: 'DOWNLOADED' | 'PRINTED' | 'EMAILED',
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.lettersService.logLetterAction(id, action || 'DOWNLOADED', actor?.id, this.extractMeta(req));
  }

  @Patch(':id/response')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Record candidate Accept or Reject response after email has been sent' })
  @ApiResponse({ status: 200, description: 'Candidate response recorded with audit log.' })
  async recordResponse(
    @Param('id') id: string,
    @Body() body: { response: 'ACCEPTED' | 'REJECTED'; remarks?: string },
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.lettersService.recordCandidateResponse(
      id,
      body.response,
      body.remarks,
      actor.id,
      this.extractMeta(req),
    );
  }

  @Patch(':id/revoke')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Revoke an issued letter' })
  @ApiResponse({ status: 200, description: 'Letter revoked.' })
  async revokeLetter(
    @Param('id') id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.lettersService.revokeLetter(id, actor.id, this.extractMeta(req));
  }

  private extractMeta(req: Request): RequestMeta {
    return {
      ipAddress: (req.ip as string) || (req.headers['x-forwarded-for'] as string) || undefined,
      userAgent: req.headers['user-agent'],
    };
  }
}
