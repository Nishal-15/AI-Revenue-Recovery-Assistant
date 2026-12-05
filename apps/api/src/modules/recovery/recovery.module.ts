import { Controller, Get, HttpException, HttpStatus, Injectable, Logger, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Role } from '@aesthetiq/shared';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, RequirePermissions } from '../../common/decorators';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Revenue Recovery bridge.
 *
 * The Revenue Recovery module (package @dental-os/revenue-recovery) reads its own `recovery` schema
 * in this same database straight from the browser, through Supabase with Row Level Security keyed
 * on Supabase Auth users. Dental OS staff have no Supabase sign-in of their own, so this endpoint
 * gives the signed-in staff member one:
 *
 *   1. finds (or creates, once) the clinic that is linked to the Dental OS;
 *   2. finds (or creates, once) a Supabase Auth user for the staff member's email, tagged with their
 *      Dental OS user id in server-only app metadata, with no password;
 *   3. records them as clinic staff with the matching role (Super Admin → owner, Doctor → dentist,
 *      Receptionist → front desk);
 *   4. returns a fresh Supabase session (about an hour, refreshed by the browser).
 *
 * Patients, appointments and enquiries are copied into the recovery schema by the Revenue Recovery
 * engine (services/engine/app/dental_os/sync.py there), which also removes staff who lose access here.
 */

const RECOVERY_ROLE: Partial<Record<Role, 'owner' | 'dentist' | 'front_desk'>> = {
  SUPER_ADMIN: 'owner',
};

const CLINIC_LOCK = 'recovery.dental_os_clinic';
const TIMEOUT_MS = 10_000;

export interface RecoverySessionDTO {
  supabaseUrl: string;
  anonKey: string;
  clinicId: string;
  accessToken: string;
  refreshToken: string;
  /** Unix seconds */
  expiresAt: number;
}

function problem(status: HttpStatus, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

@Injectable()
export class RecoveryService {
  private readonly logger = new Logger(RecoveryService.name);
  private clinicId: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async session(actor: AuthUser): Promise<RecoverySessionDTO> {
    const e = env();
    if (!e.SUPABASE_URL || !e.SUPABASE_ANON_KEY || !e.SUPABASE_SERVICE_ROLE_KEY) {
      throw problem(HttpStatus.SERVICE_UNAVAILABLE, 'RECOVERY_NOT_CONFIGURED', 'Revenue Recovery isn’t set up yet. Ask the Super Admin to add the Supabase keys.');
    }
    const role = RECOVERY_ROLE[actor.role];
    if (!role) throw problem(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'Your role can’t open Revenue Recovery');

    const user = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { id: true, email: true, firstName: true, lastName: true, status: true } });
    if (!user || user.status !== 'ACTIVE') throw problem(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'Your account is not active');

    const clinicId = await this.linkedClinic();
    const supabaseUserId = await this.supabaseUser(user.id, user.email, `${user.firstName} ${user.lastName}`.trim());
    const fullName = `${user.firstName} ${user.lastName}`.trim() || user.email;
    await this.prisma.$executeRaw`
      INSERT INTO recovery.clinic_staff (clinic_id, user_id, full_name, role)
      VALUES (${clinicId}::uuid, ${supabaseUserId}::uuid, ${fullName}, ${role}::recovery.staff_role)
      ON CONFLICT (clinic_id, user_id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role`;

    const session = await this.signIn(user.email);
    return { supabaseUrl: e.SUPABASE_URL.replace(/\/$/, ''), anonKey: e.SUPABASE_ANON_KEY, clinicId, ...session };
  }

  /** The one recovery clinic linked to the Dental OS; created (with the starter reminders) on first use. */
  private async linkedClinic(): Promise<string> {
    if (this.clinicId) return this.clinicId;
    const [installed] = await this.prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'recovery' AND table_name = 'clinics' AND column_name = 'dental_os_linked'
      ) AS ok`;
    if (!installed?.ok) {
      throw problem(HttpStatus.SERVICE_UNAVAILABLE, 'RECOVERY_NOT_INSTALLED', 'Revenue Recovery tables aren’t in the database yet. Run its setup SQL first (see docs/12-revenue-recovery.md).');
    }
    const e = env();
    const id = await this.prisma.$transaction(async (tx) => {
      // Two staff opening the page at the same moment must not create two clinics.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CLINIC_LOCK}))`;
      const [existing] = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM recovery.clinics WHERE dental_os_linked LIMIT 1`;
      if (existing) return existing.id;
      const [created] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO recovery.clinics (name, phone, address, timezone, currency, dental_os_linked)
        VALUES (${e.CLINIC_NAME}, ${e.CLINIC_PHONE}, ${e.CLINIC_ADDRESS}, ${e.CLINIC_TIMEZONE}, 'INR', true)
        RETURNING id::text AS id`;
      await tx.$executeRaw`INSERT INTO recovery.clinic_settings (clinic_id) VALUES (${created!.id}::uuid) ON CONFLICT (clinic_id) DO NOTHING`;
      await tx.$executeRaw`SELECT recovery.install_default_automations(${created!.id}::uuid)`;
      this.logger.log('Created the Revenue Recovery clinic linked to the Dental OS');
      return created!.id;
    });
    this.clinicId = id;
    return id;
  }

  /**
   * The staff member's Supabase Auth user. Only a user this bridge created (tagged with this Dental OS
   * user id in app metadata, which only the server can set) is accepted: an account someone registered
   * with the same email elsewhere is never handed clinic access.
   */
  private async supabaseUser(dentalOsUserId: string, email: string, fullName: string): Promise<string> {
    const find = () => this.prisma.$queryRaw<{ id: string; dos: string | null }[]>`
      SELECT id::text AS id, raw_app_meta_data ->> 'dental_os_user_id' AS dos FROM auth.users WHERE lower(email) = lower(${email}) LIMIT 1`;
    let [found] = await find();
    if (!found) {
      const res = await this.admin('/auth/v1/admin/users', {
        email,
        email_confirm: true,
        app_metadata: { dental_os_user_id: dentalOsUserId },
        user_metadata: { full_name: fullName },
      });
      if (res.ok) {
        const created = (await res.json()) as { id: string };
        return created.id;
      }
      // Created by a parallel request a moment ago: use that one.
      [found] = await find();
      if (!found) {
        this.logger.error(`Supabase refused to create the Revenue Recovery user (${res.status}): ${await res.text().catch(() => '')}`);
        throw problem(HttpStatus.BAD_GATEWAY, 'RECOVERY_SIGN_IN_FAILED', 'Couldn’t sign you in to Revenue Recovery. Please try again.');
      }
    }
    if (found.dos !== dentalOsUserId) {
      throw problem(
        HttpStatus.CONFLICT,
        'RECOVERY_ACCOUNT_CONFLICT',
        'Your email already has a separate Revenue Recovery account in this Supabase project. Ask the Super Admin to remove it in Supabase → Authentication → Users, then try again.',
      );
    }
    return found.id;
  }

  /** A session for the user, without sending any email: an admin magic link, redeemed straight away. */
  private async signIn(email: string): Promise<Omit<RecoverySessionDTO, 'supabaseUrl' | 'anonKey' | 'clinicId'>> {
    const link = await this.admin('/auth/v1/admin/generate_link', { type: 'magiclink', email });
    if (link.status === 429) throw problem(HttpStatus.TOO_MANY_REQUESTS, 'RECOVERY_RATE_LIMITED', 'Please wait a minute and open Revenue Recovery again.');
    const body = link.ok ? ((await link.json()) as { hashed_token?: string; properties?: { hashed_token?: string } }) : null;
    const tokenHash = body?.hashed_token ?? body?.properties?.hashed_token;
    if (!tokenHash) {
      this.logger.error(`Supabase generate_link failed (${link.status}): ${link.ok ? 'no token in response' : await link.text().catch(() => '')}`);
      throw problem(HttpStatus.BAD_GATEWAY, 'RECOVERY_SIGN_IN_FAILED', 'Couldn’t sign you in to Revenue Recovery. Please try again.');
    }
    const e = env();
    for (const type of ['magiclink', 'email'] as const) {
      const res = await fetch(`${e.SUPABASE_URL!.replace(/\/$/, '')}/auth/v1/verify`, {
        method: 'POST',
        headers: { apikey: e.SUPABASE_ANON_KEY!, 'content-type': 'application/json' },
        body: JSON.stringify({ type, token_hash: tokenHash }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const s = (await res.json()) as { access_token?: string; refresh_token?: string; expires_at?: number; expires_in?: number };
      if (s.access_token && s.refresh_token) {
        return { accessToken: s.access_token, refreshToken: s.refresh_token, expiresAt: s.expires_at ?? Math.floor(Date.now() / 1000) + (s.expires_in ?? 3600) };
      }
    }
    this.logger.error('Supabase did not accept the Revenue Recovery sign-in link');
    throw problem(HttpStatus.BAD_GATEWAY, 'RECOVERY_SIGN_IN_FAILED', 'Couldn’t sign you in to Revenue Recovery. Please try again.');
  }

  /** Supabase Auth admin call with the secret key (legacy service_role JWT or new sb_secret_ key). */
  private admin(path: string, body: unknown) {
    const e = env();
    const key = e.SUPABASE_SERVICE_ROLE_KEY!;
    return fetch(`${e.SUPABASE_URL!.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { apikey: key, ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}

@ApiTags('recovery')
@Controller('recovery')
export class RecoveryController {
  constructor(private readonly recovery: RecoveryService) {}

  /** A Supabase session for the Revenue Recovery module (Super Admin only). */
  @Get('session')
  @ApiBearerAuth()
  @RequirePermissions('recovery:use')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Audit({ action: 'recovery.session', entityType: 'User' })
  session(@CurrentUser() user: AuthUser) {
    return this.recovery.session(user);
  }
}

@Module({
  controllers: [RecoveryController],
  providers: [RecoveryService],
})
export class RecoveryModule {}
