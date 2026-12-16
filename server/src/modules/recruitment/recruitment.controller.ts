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
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags, ApiQuery } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../../core/throttle/rate-limit.js';
import type { Request } from 'express';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import { Public } from '../../core/decorators/public.decorator.js';
import { AppRole, Roles } from '../../core/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { RecruitmentService, type RequestMeta } from './recruitment.service.js';
import { CreateCandidateDto } from './dto/create-candidate.dto.js';
import { EvaluateRoundDto } from './dto/evaluate-round.dto.js';
import { UpdateCandidateStatusDto } from './dto/update-candidate-status.dto.js';
import { CandidateFilterDto } from './dto/candidate-filter.dto.js';
import { VerifyCandidateDto } from './dto/verify-candidate.dto.js';
import { ScheduleInterviewDto } from './dto/schedule-interview.dto.js';
import { UpdateInterviewDto } from './dto/update-interview.dto.js';
import type { InterviewStatus } from '@prisma/client';

@ApiTags('Recruitment ATS & Walk-In Tracker')
@ApiBearerAuth('JWT-auth')
@Controller('recruitment')
export class RecruitmentController {
  constructor(private readonly recruitmentService: RecruitmentService) {}

  @Get('team-leaders')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({ summary: 'Get list of active Team Leaders for walk-in candidate assignment' })
  @ApiResponse({ status: 200, description: 'Team leaders list retrieved.' })
  async getTeamLeaders() {
    return this.recruitmentService.getTeamLeaders();
  }

  @Get('hr-coordinators')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({ summary: 'Get list of active HR Coordinators for HR Round interviewer dropdown' })
  @ApiResponse({ status: 200, description: 'HR Coordinators list retrieved.' })
  async getHrCoordinators() {
    return this.recruitmentService.getHrCoordinators();
  }

  @Post('walk-in')
  @Public()
  @Throttle(RATE_LIMITS.publicForm)
  @ApiOperation({ summary: 'Public QR walk-in candidate self-registration endpoint' })
  @ApiResponse({ status: 201, description: 'Walk-in candidate registered in REGISTERED status.' })
  async registerWalkIn(@Body() dto: CreateCandidateDto, @Req() req: Request) {
    await this.recruitmentService.createCandidate(
      dto,
      undefined,
      this.extractMeta(req),
      'QR_WALKIN',
    );
    // Anyone can post this form, and a booked candidate is matched by mobile
    // number, so never echo the stored record (email, CTC, HR notes) back.
    return { received: true };
  }

  @Get('stats')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({
    summary: 'Get walk-in candidate metrics, selection rate & HR/MR rejection counts',
  })
  @ApiQuery({
    name: 'visitDate',
    required: false,
    example: '2026-11-25',
    description: 'Filter stats by specific walk-in date (YYYY-MM-DD)',
  })
  @ApiQuery({
    name: 'teamLeaderId',
    required: false,
    description: 'Filter stats by specific team leader ID',
  })
  @ApiQuery({
    name: 'teamLeaderName',
    required: false,
    description: 'Filter stats by specific team leader name',
  })
  @ApiResponse({ status: 200, description: 'Recruitment statistics computed successfully.' })
  async getRecruitmentStats(
    @Query('visitDate') visitDate?: string,
    @Query('teamLeaderId') teamLeaderId?: string,
    @Query('teamLeaderName') teamLeaderName?: string,
    @CurrentUser() actor?: AuthenticatedUser,
  ) {
    return this.recruitmentService.getRecruitmentStats(visitDate, actor, teamLeaderId, teamLeaderName);
  }

  @Get('candidates')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({
    summary: 'List walk-in candidates with filters for Department, Status, Visit Date & Team Leader',
  })
  @ApiResponse({ status: 200, description: 'Candidates list retrieved.' })
  async getCandidates(
    @Query() filter: CandidateFilterDto,
    @CurrentUser() actor?: AuthenticatedUser,
  ) {
    return this.recruitmentService.getCandidates(filter, actor);
  }

  @Get('candidates/:id')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({ summary: 'Get candidate details with HR and MR evaluation logs' })
  @ApiResponse({ status: 200, description: 'Candidate profile found.' })
  @ApiResponse({ status: 404, description: 'Candidate not found.' })
  async getCandidateById(
    @Param('id') id: string,
    @CurrentUser() actor?: AuthenticatedUser,
  ) {
    return this.recruitmentService.getCandidateById(id, actor);
  }

  @Patch('candidates/:id/verify')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'HR validates walk-in candidate, assigns Team Lead & confidential notes, and forwards to HR Round' })
  @ApiResponse({ status: 200, description: 'Candidate verified and optionally moved to HR_ROUND.' })
  async verifyCandidate(
    @Param('id') id: string,
    @Body() dto: VerifyCandidateDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.recruitmentService.verifyAndForwardCandidate(
      id,
      dto,
      actor,
      this.extractMeta(req),
    );
  }

  @Post('candidates')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Register a new walk-in candidate visiting the office' })
  @ApiResponse({ status: 201, description: 'Candidate walk-in registered in REGISTERED status.' })
  async createCandidate(
    @Body() dto: CreateCandidateDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.recruitmentService.createCandidate(dto, actor.id, this.extractMeta(req));
  }

  @Post('candidates/:id/evaluate-round')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({
    summary: 'Evaluate HR Round or MR Round (Pass to next round or Reject with reason)',
  })
  @ApiResponse({
    status: 200,
    description: 'Round evaluated: status transitioned to next round, selected, or rejected.',
  })
  async evaluateRound(
    @Param('id') id: string,
    @Body() dto: EvaluateRoundDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.recruitmentService.evaluateRound(id, dto, actor, this.extractMeta(req));
  }

  @Patch('candidates/:id/status')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Manual candidate status override' })
  @ApiResponse({ status: 200, description: 'Status updated.' })
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateCandidateStatusDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.recruitmentService.updateStatus(id, dto, actor?.id, this.extractMeta(req));
  }

  // --- Interview tracker ---

  @Post('interviews')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Schedule an interview (links an existing candidate or creates one inline)' })
  @ApiResponse({ status: 201, description: 'Interview scheduled.' })
  async scheduleInterview(
    @Body() dto: ScheduleInterviewDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.recruitmentService.scheduleInterview(dto, actor.id, this.extractMeta(req));
  }

  @Get('interviews')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({ summary: 'List interviews between two dates for the calendar view' })
  @ApiQuery({ name: 'from', required: false, example: '2026-12-01' })
  @ApiQuery({ name: 'to', required: false, example: '2026-12-31' })
  @ApiQuery({ name: 'status', required: false })
  @ApiResponse({ status: 200, description: 'Interviews retrieved.' })
  async getInterviews(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: InterviewStatus,
    @CurrentUser() actor?: AuthenticatedUser,
  ) {
    return this.recruitmentService.getInterviews({ from, to, status }, actor);
  }

  @Get('interviews/today')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @ApiOperation({ summary: "Today's interviews with a count, for the dashboard card" })
  @ApiResponse({ status: 200, description: "Today's interviews retrieved." })
  async getTodayInterviews(@CurrentUser() actor: AuthenticatedUser) {
    return this.recruitmentService.getTodayInterviews(actor);
  }

  @Patch('interviews/:id')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Reschedule an interview or change its status (arrived / no-show / done / cancelled)' })
  @ApiResponse({ status: 200, description: 'Interview updated.' })
  async updateInterview(
    @Param('id') id: string,
    @Body() dto: UpdateInterviewDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.recruitmentService.updateInterview(id, dto, actor.id, this.extractMeta(req));
  }

  @Patch('interviews/:id/arrive')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR)
  @ApiOperation({ summary: 'Mark the candidate as arrived and start their HR round' })
  @ApiResponse({ status: 200, description: 'Marked arrived; candidate moved to HR_ROUND if still registered.' })
  async markArrived(
    @Param('id') id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.recruitmentService.markArrivedAndStartHr(id, actor.id, this.extractMeta(req));
  }

  private extractMeta(req: Request): RequestMeta {
    return {
      ipAddress: (req.ip as string) || (req.headers['x-forwarded-for'] as string) || undefined,
      userAgent: req.headers['user-agent'],
    };
  }
}
