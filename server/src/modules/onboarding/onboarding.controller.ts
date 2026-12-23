import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import { AppRole, Roles } from '../../core/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { OnboardingService } from './onboarding.service.js';
import { UpdateChapterProgressDto } from './dto/induction.dto.js';
import { SaveInductionLearningStateDto } from './dto/save-induction-learning-state.dto.js';

@ApiTags('Onboarding & Induction LMS')
@ApiBearerAuth('JWT-auth')
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Get('learning-state')
  @ApiOperation({
    summary: 'Get the signed-in employee’s saved induction learning progress',
  })
  getLearningState(@CurrentUser() user: AuthenticatedUser) {
    return this.onboardingService.getLearningState(user.id);
  }

  @Put('learning-state')
  @ApiOperation({
    summary: 'Save the signed-in employee’s induction learning progress',
  })
  saveLearningState(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveInductionLearningStateDto,
  ) {
    return this.onboardingService.saveLearningState(user, dto.state);
  }

  @Roles(AppRole.SUPER_ADMIN)
  @Get('induction/users/:userId/status')
  @ApiOperation({ summary: 'Super Admin: where a person is with the induction' })
  getInductionStatus(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.onboardingService.getInductionStatus(userId);
  }

  @Roles(AppRole.SUPER_ADMIN)
  @Post('induction/users/:userId/complete')
  @ApiOperation({ summary: 'Super Admin emergency override: mark a person’s whole induction as passed' })
  forceCompleteInduction(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.onboardingService.forceCompleteInduction(userId, actor.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('induction/completion-seen')
  @ApiOperation({
    summary: 'The signed-in person has seen the "induction completed" screen after a Super Admin override',
  })
  markManualCompletionSeen(@CurrentUser() user: AuthenticatedUser) {
    return this.onboardingService.markManualCompletionSeen(user.id);
  }

  @Get('induction/employee')
  @ApiOperation({ summary: 'Get induction employee details' })
  async getEmployee(@CurrentUser() user: AuthenticatedUser) {
    return this.onboardingService.getEmployeeInduction(user.id);
  }

  @Get('induction/sessions')
  @ApiOperation({ summary: 'Get all 7 induction sessions with progress' })
  async getSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.onboardingService.getInductionSessions(user.id);
  }

  @Get('induction/chapters')
  @ApiOperation({ summary: 'Get all 22 induction handbook chapters' })
  async getChapters(@CurrentUser() user: AuthenticatedUser) {
    return this.onboardingService.getInductionChapters(user.id);
  }

  @Get('induction/progress')
  @ApiOperation({ summary: 'Get overall induction progress metrics' })
  async getProgress(@CurrentUser() user: AuthenticatedUser) {
    return this.onboardingService.getInductionProgress(user.id);
  }

  @Get('induction/notifications')
  @ApiOperation({ summary: 'Get induction notifications' })
  async getNotifications(@CurrentUser() user: AuthenticatedUser) {
    return this.onboardingService.getNotifications(user.id);
  }

  @Patch('induction/notifications/:id/read')
  @ApiOperation({ summary: 'Mark induction notification as read' })
  async markNotificationRead(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.onboardingService.markNotificationRead(id, user.id);
  }

  @Patch('induction/chapters/:chapterId/progress')
  @ApiOperation({ summary: 'Update induction chapter completion or progress' })
  async updateChapterProgress(
    @Param('chapterId') chapterId: string,
    @Body() dto: UpdateChapterProgressDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.onboardingService.updateChapterProgress(
      chapterId,
      dto.status,
      user.id,
      dto.progressPercentage,
    );
  }
}
