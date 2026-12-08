import { Body, Controller, Delete, Get, Headers, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { NotificationsService } from './notifications.service.js';
import { PushService } from './push.service.js';
import { PushSubscribeDto, PushUnsubscribeDto } from './dto/push-subscription.dto.js';

@ApiTags('Notifications')
@ApiBearerAuth('JWT-auth')
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly pushService: PushService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get portal notifications for current user' })
  getMyNotifications(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.getMyNotifications(user.id);
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.markAllRead(user.id);
  }

  // ── Web Push (declared before ':id' routes) ─────────────────────────
  @Get('push/public-key')
  @ApiOperation({ summary: 'VAPID public key for subscribing this device to push notifications' })
  pushPublicKey() {
    return { enabled: this.pushService.isEnabled, publicKey: this.pushService.publicKey };
  }

  @Post('push/subscribe')
  @ApiOperation({ summary: 'Register this device for push notifications' })
  pushSubscribe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PushSubscribeDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.pushService.subscribe(user.id, dto, userAgent);
  }

  @Post('push/unsubscribe')
  @ApiOperation({ summary: 'Stop push notifications on this device (also called on logout)' })
  pushUnsubscribe(@CurrentUser() user: AuthenticatedUser, @Body() dto: PushUnsubscribeDto) {
    return this.pushService.unsubscribe(user.id, dto.endpoint);
  }

  @Post('test')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Send myself a test notification (in-app + my push devices)' })
  sendTest(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.sendTest(user.id);
  }

  @Post('app-install-reminder')
  @ApiOperation({ summary: 'Phone browser without the app: send an "install the app" reminder if one is due' })
  appInstallReminder(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.remindAppInstall(user.id);
  }

  @Delete('read')
  @ApiOperation({ summary: 'Delete all of my read notifications' })
  clearRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.clearRead(user.id);
  }

  @Patch(':id/unread')
  @ApiOperation({ summary: 'Mark a notification as unread' })
  markUnread(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.notificationsService.markUnread(user.id, id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Dismiss (delete) one of my notifications' })
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.notificationsService.remove(user.id, id);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a notification as read' })
  markRead(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.notificationsService.markRead(user.id, id);
  }
}
