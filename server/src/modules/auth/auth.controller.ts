import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../../core/throttle/rate-limit.js';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import { Public } from '../../core/decorators/public.decorator.js';
import { AppRole, Roles } from '../../core/decorators/roles.decorator.js';
import { AuthService, type RequestMeta } from './auth.service.js';
import { AuthTokensResponseDto, AuthUserViewDto } from './dto/auth-response.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterUserDto } from './dto/register-user.dto.js';
import type { AuthenticatedUser } from './types/jwt-payload.type.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle(RATE_LIMITS.login)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate with email and password' })
  @ApiResponse({ status: 200, type: AuthTokensResponseDto })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    // A query parameter, so web and API versions that don't know it yet still sign in normally.
    @Query('ask') ask?: string,
  ) {
    const result = await this.authService.login(
      dto,
      this.extractMeta(req),
      ask === '1' ? { ownToken: this.extractRefreshCookie(req) } : undefined,
    );
    if ('inUseOn' in result) return { inUseOn: result.inUseOn };
    this.setRefreshCookie(res, result.refreshToken);
    return {
      accessToken: result.accessToken,
      user: result.user,
    };
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @Post('register')
  @ApiOperation({ summary: 'Provision a new employee user (SuperAdmin / HR Admin only)' })
  @ApiResponse({ status: 201, type: AuthUserViewDto })
  register(
    @Body() dto: RegisterUserDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<AuthUserViewDto> {
    return this.authService.register(dto, actor.id, this.extractMeta(req), actor.role);
  }

  @Public()
  @Throttle(RATE_LIMITS.tokenRefresh)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate access and refresh tokens' })
  @ApiResponse({ status: 200, type: AuthTokensResponseDto })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto?: Partial<RefreshTokenDto>,
  ) {
    const token = this.extractRefreshCookie(req) || dto?.refreshToken;
    if (!token) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'You were signed out. Please sign in again.',
        reason: 'signed-out',
      });
    }
    const result = await this.authService.refreshTokens(token, this.extractMeta(req));
    this.setRefreshCookie(res, result.refreshToken);
    return {
      accessToken: result.accessToken,
      user: result.user,
    };
  }

  @ApiBearerAuth('JWT-auth')
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke refresh token and log out' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = this.extractRefreshCookie(req);
    this.clearRefreshCookie(res);
    return this.authService.logout(user.id, this.extractMeta(req), refreshToken);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('me')
  @ApiOperation({ summary: 'Get current authenticated user profile & permissions' })
  @ApiResponse({ status: 200, type: AuthUserViewDto })
  getProfile(@CurrentUser() user: AuthenticatedUser): Promise<AuthUserViewDto> {
    return this.authService.getProfile(user);
  }

  @ApiBearerAuth('JWT-auth')
  @Patch('change-password')
  @ApiOperation({ summary: 'Change current user password' })
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.authService.changePassword(user.id, dto, this.extractMeta(req));
  }

  @Public()
  @Throttle(RATE_LIMITS.passwordResetRequest)
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a 6-digit password reset OTP (valid 45s) to employee email' })
  forgotPassword(@Body('email') email: string, @Req() req: Request) {
    return this.authService.forgotPassword(email, this.extractMeta(req));
  }

  @Public()
  @Throttle(RATE_LIMITS.passwordResetVerify)
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify 6-digit password reset OTP within 45 seconds' })
  verifyOtp(@Body() body: { email: string; otp: string }, @Req() req: Request) {
    return this.authService.verifyResetOtp(body.email, body.otp, this.extractMeta(req));
  }

  @Public()
  @Throttle(RATE_LIMITS.passwordResetVerify)
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset employee password (4-10 chars) after OTP verification' })
  resetPassword(
    @Body() body: { email: string; otp: string; newPassword: string },
    @Req() req: Request,
  ) {
    return this.authService.resetPassword(body.email, body.otp, body.newPassword, this.extractMeta(req));
  }

  private setRefreshCookie(res: Response, refreshToken: string) {
    const isProd = process.env.NODE_ENV === 'production';
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'strict',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private clearRefreshCookie(res: Response) {
    const isProd = process.env.NODE_ENV === 'production';
    res.clearCookie('refreshToken', {
      httpOnly: true,
      secure: isProd,
      sameSite: 'strict',
      path: '/',
    });
  }

  private extractRefreshCookie(req: Request): string | undefined {
    const cookieHeader = req.headers.cookie;
    if (!cookieHeader) return undefined;
    for (const part of cookieHeader.split(';')) {
      const [rawName, ...rest] = part.trim().split('=');
      if (rawName === 'refreshToken') {
        return decodeURIComponent(rest.join('='));
      }
    }
    return undefined;
  }

  private extractMeta(req: Request): RequestMeta {
    return {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }
}
