import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  forgotPasswordSchema,
  googleRegisterSchema,
  loginSchema,
  mfaVerifySchema,
  registerPatientSchema,
  resetPasswordSchema,
  type LoginInput,
  type RegisterPatientInput,
} from '@aesthetiq/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { AuthUser, RequestMeta } from '../../common/auth-user';
import { AllowMfaPending, CurrentUser, Public, ReqMeta } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { env, isProd } from '../../config/env';
import { AuthService, type SessionResult } from './auth.service';
import { TokenService } from './token.service';

const otpResendSchema = z.object({ mfaToken: z.string().min(20).max(2000) });
/** Google Identity Services ID token (a signed JWT). */
const googleSignInSchema = z.object({ credential: z.string().min(100).max(4096) });
/** __Secure- prefix in production: browsers only accept it over HTTPS with the Secure flag. */
const REFRESH_COOKIE = process.env.NODE_ENV === 'production' ? '__Secure-af_rt' : 'af_rt';
const COOKIE_PATH = '/api/v1/auth';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
  ) {}

  private setRefreshCookie(res: Response, token: string, expiresAt?: Date) {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: isProd(),
      sameSite: 'strict',
      path: COOKIE_PATH,
      ...(expiresAt ? { expires: expiresAt } : { maxAge: env().REFRESH_TTL_DAYS * 86_400_000 }),
    });
  }

  private respond(res: Response, result: SessionResult) {
    this.setRefreshCookie(res, result.refreshToken, result.expiresAt);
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

  /** "Sign in with Google" for existing accounts; staff continue to the emailed code like after a password. */
  @Post('google')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async google(
    @Body(new ZodPipe(googleSignInSchema)) body: z.infer<typeof googleSignInSchema>,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.loginWithGoogle(body.credential, meta);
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

  /** Send a fresh sign-in code for the same attempt (30-second cooldown). */
  @Post('otp/resend')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  resendOtp(@Body(new ZodPipe(otpResendSchema)) body: z.infer<typeof otpResendSchema>, @ReqMeta() meta: RequestMeta) {
    return this.auth.resendOtp(body.mfaToken, meta);
  }

  /** "Sign up with Google" for new patients (an existing patient is simply signed in). */
  @Post('register/google')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  async registerWithGoogle(
    @Body(new ZodPipe(googleRegisterSchema)) body: z.infer<typeof googleRegisterSchema>,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.registerPatientWithGoogle(body, meta);
    if ('mfaRequired' in result) return result;
    return this.respond(res, result);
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
    // Cookie-authenticated endpoint: besides SameSite=Strict, refuse browser requests from origins not on the allow-list.
    const origin = req.get('origin');
    if (origin && !env().CORS_ORIGINS.split(',').map((o) => o.trim()).includes(origin)) throw new ForbiddenException('Origin not allowed');
    const token = (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
    if (!token) throw new UnauthorizedException('No session');
    const { accessToken, refreshToken, user, expiresAt } = await this.tokens.rotate(token, meta);
    this.setRefreshCookie(res, refreshToken, expiresAt);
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
