import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { NotificationsService } from './notifications.service.js';
import { CELEBRATION_KINDS, CelebrationsService, type CelebrationKind } from './celebrations.service.js';
import { CelebrationThanksDto, CelebrationWishDto } from './dto/celebration.dto.js';

@ApiTags('Notifications')
@ApiBearerAuth('JWT-auth')
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly celebrations: CelebrationsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get portal notifications for current user' })
  getMyNotifications(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.getMyNotifications(user.id);
  }

  @Get('celebrations')
  @ApiOperation({ summary: "Today's birthdays and work anniversaries (no dates are returned)" })
  todaysCelebrations(@CurrentUser() user: AuthenticatedUser) {
    return this.celebrations.today({ id: user.id, role: user.role });
  }

  @Post('celebrations/:kind/:userId/announce')
  @ApiOperation({ summary: 'HR announces a birthday or work anniversary today, so everyone sees it on the dashboard' })
  announceCelebration(
    @CurrentUser() user: AuthenticatedUser,
    @Param('kind') kind: string,
    @Param('userId') userId: string,
    @Req() req: Request,
  ) {
    return this.celebrations.announce({ id: user.id, role: user.role }, parseKind(kind), userId, metaOf(req));
  }

  @Post('celebrations/:kind/:userId/unannounce')
  @ApiOperation({ summary: 'HR undoes an announcement (hidden again from everyone but HR)' })
  unannounceCelebration(
    @CurrentUser() user: AuthenticatedUser,
    @Param('kind') kind: string,
    @Param('userId') userId: string,
    @Req() req: Request,
  ) {
    return this.celebrations.unannounce({ id: user.id, role: user.role }, parseKind(kind), userId, metaOf(req));
  }

  @Post('celebrations/:kind/:userId/wish')
  @ApiOperation({ summary: 'Wish a colleague a happy birthday or work anniversary (an in-app notification, once a day)' })
  wishCelebration(
    @CurrentUser() user: AuthenticatedUser,
    @Param('kind') kind: string,
    @Param('userId') userId: string,
    @Body() body: CelebrationWishDto,
  ) {
    return this.celebrations.wish({ id: user.id, name: user.name }, parseKind(kind), userId, body?.message);
  }

  @Post('celebrations/wishes/:wishId/thank')
  @ApiOperation({ summary: 'Thank a colleague for their wish (a notification to them; once per wish)' })
  thankWish(@CurrentUser() user: AuthenticatedUser, @Param('wishId') wishId: string, @Body() body: CelebrationThanksDto) {
    return this.celebrations.thank({ id: user.id, name: user.name }, wishId, body.reply);
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.markAllRead(user.id);
  }

  @Post('app-install-reminder')
  @ApiOperation({ summary: 'Phone browser without the app: send an "install the app" reminder if one is due' })
  appInstallReminder(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.remindAppInstall(user.id);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a notification as read' })
  markRead(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.notificationsService.markRead(user.id, id);
  }
}

/** 'birthday' or 'anniversary' in the URL. */
function parseKind(kind: string): CelebrationKind {
  const k = kind.toUpperCase() as CelebrationKind;
  if (!CELEBRATION_KINDS.includes(k)) throw new BadRequestException('Unknown celebration');
  return k;
}

function metaOf(req: Request) {
  return { ipAddress: req.ip, userAgent: req.headers['user-agent'] };
}
