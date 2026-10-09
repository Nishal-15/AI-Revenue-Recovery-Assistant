import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  forgotPasswordSchema,
  loginSchema,
  mfaEnableSchema,
  mfaVerifySchema,
  registerPatientSchema,
  resetPasswordSchema,
  type LoginInput,
  type RegisterPatientInput,
} from '@aesthetiq/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { AuthUser, RequestMeta } from '../../common/auth-user';
import { AllowMfaPending, CurrentUser, Public, ReqMeta } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { env, isProd } from '../../config/env';
import { AuthService, type SessionResult } from './auth.service';
import { TokenService } from './token.service';

const REFRESH_COOKIE = 'af_rt';
const COOKIE_PATH = '/api/v1/auth';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
  ) {}

  private setRefreshCookie(res: Response, token: string) {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: isProd(),
      sameSite: 'strict',
      path: COOKIE_PATH,
      maxAge: env().REFRESH_TTL_DAYS * 86_400_000,
    });
  }

  private respond(res: Response, result: SessionResult) {
    this.setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Post('login')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(
    @Body(new ZodPipe(loginSchema)) body: LoginInput,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(body.email, body.password, meta);
    if ('mfaRequired' in result) return result;
    return this.respond(res, result);
  }

  @Post('mfa/verify')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyMfa(
    @Body(new ZodPipe(mfaVerifySchema)) body: z.infer<typeof mfaVerifySchema>,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(res, await this.auth.verifyMfa(body.mfaToken, body.code, meta));
  }

  @Post('register')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  async register(
    @Body(new ZodPipe(registerPatientSchema)) body: RegisterPatientInput,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(res, await this.auth.registerPatient(body, meta));
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(@Req() req: Request, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    const token = (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
    if (!token) throw new UnauthorizedException('No session');
    const { accessToken, refreshToken, user } = await this.tokens.rotate(token, meta);
    this.setRefreshCookie(res, refreshToken);
    return { accessToken, user: await this.auth.me(user.id) };
  }

  @Post('logout')
  @HttpCode(204)
  @AllowMfaPending()
  async logout(@CurrentUser() user: AuthUser, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(user, meta);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @Get('me')
  @ApiBearerAuth()
  @AllowMfaPending()
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Post('mfa/setup')
  @ApiBearerAuth()
  @AllowMfaPending()
  setupMfa(@CurrentUser() user: AuthUser) {
    return this.auth.beginMfaSetup(user);
  }

  @Post('mfa/enable')
  @ApiBearerAuth()
  @AllowMfaPending()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  enableMfa(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(mfaEnableSchema)) body: z.infer<typeof mfaEnableSchema>,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.auth.enableMfa(user, body.code, meta);
  }

  @Post('password/forgot')
  @Public()
  @HttpCode(202)
  @Throttle({ default: { limit: 3, ttl: 900_000 } })
  async forgot(@Body(new ZodPipe(forgotPasswordSchema)) body: z.infer<typeof forgotPasswordSchema>, @ReqMeta() meta: RequestMeta) {
    await this.auth.forgotPassword(body.email, meta);
    return { message: 'If that email is registered, a reset link is on its way.' };
  }

  @Post('password/reset')
  @Public()
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async reset(@Body(new ZodPipe(resetPasswordSchema)) body: z.infer<typeof resetPasswordSchema>, @ReqMeta() meta: RequestMeta) {
    await this.auth.resetPassword(body.token, body.password, meta);
  }
}
