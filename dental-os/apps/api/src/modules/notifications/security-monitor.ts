import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type Redis from 'ioredis';
import { REDIS } from '../../redis/redis.module';
import { AUDIT_RECORDED, AuditService, type AuditEntry } from '../audit/audit.service';
import { InboxService } from './inbox';
import { NotificationsService } from './notifications.service';

/** Thresholds (per person, rolling window). Tuned for a single clinic; raise them for a busy group practice. */
export const SECURITY_THRESHOLDS = {
  /** documents opened/downloaded and records exported in an hour */
  downloadsPerHour: 60,
  /** different patients whose records one person opened in an hour */
  distinctPatientsPerHour: 30,
  /** refused requests for records (probing other ids) in 10 minutes */
  deniedPer10Min: 8,
  /** failed sign-ins from one IP address in 15 minutes (credential stuffing) */
  failedLoginsPerIpPer15Min: 15,
} as const;

const DOWNLOADS = new Set(['file.view', 'file.download', 'record.export', 'invoice.download']);
const RECORD_READS = new Set(['patient.read', 'record.read', 'record.chart.read', 'prescription.read', 'record.export', 'file.list', 'consent.read']);
const STAFF_ROLES = new Set(['SUPER_ADMIN', 'CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE']);
const KNOWN_IP_DAYS = 90;

/**
 * Watches the audit stream (every PHI read, download, sign-in and refusal is audited) and raises
 * alerts in the Super Admin's live feed, recording each alert in the audit log too:
 *  - bulk downloads and exports;
 *  - unusual record access (many different patients in an hour);
 *  - repeated refusals (someone trying other patients' ids);
 *  - sign-in from a new IP address (the person is told as well) and account lockouts;
 *  - many failed sign-ins from one address.
 * Counters live in Redis (shared by all API instances); each alert fires at most once per window.
 * Alerts carry ids and counts only, never patient details.
 */
@Injectable()
export class SecurityMonitor {
  private readonly logger = new Logger(SecurityMonitor.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly notifications: NotificationsService,
    private readonly inbox: InboxService,
    private readonly audit: AuditService,
  ) {}

  @OnEvent(AUDIT_RECORDED, { async: true })
  async onAudit(entry: AuditEntry): Promise<void> {
    try {
      await this.inspect(entry);
    } catch (err) {
      this.logger.warn(`Security monitor skipped an event: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async inspect(e: AuditEntry) {
    const actor = e.actorId ?? undefined;
    if (actor && DOWNLOADS.has(e.action)) {
      const n = await this.count(`secmon:dl:${actor}`, 3600);
      if (n > SECURITY_THRESHOLDS.downloadsPerHour) await this.alert(`dl:${actor}`, 3600, 'security.bulk_download', `Possible bulk download: ${n} documents or exports in the last hour`, e);
    }
    if (actor && e.patientId && RECORD_READS.has(e.action)) {
      const key = `secmon:pts:${actor}`;
      await this.redis.sadd(key, e.patientId);
      if ((await this.redis.ttl(key)) < 0) await this.redis.expire(key, 3600); // window starts at the first record opened
      const n = await this.redis.scard(key);
      if (n > SECURITY_THRESHOLDS.distinctPatientsPerHour) await this.alert(`pts:${actor}`, 3600, 'security.unusual_access', `Unusual record access: ${n} different patients opened in the last hour`, e);
    }
    if (actor && e.action === 'security.access_denied') {
      const n = await this.count(`secmon:deny:${actor}`, 600);
      if (n >= SECURITY_THRESHOLDS.deniedPer10Min) await this.alert(`deny:${actor}`, 600, 'security.probing', `${n} refused attempts to open records in 10 minutes (possible id guessing)`, e);
    }
    if (e.action === 'auth.login.failed') {
      if (e.ip) {
        const n = await this.count(`secmon:fail-ip:${e.ip}`, 900);
        if (n > SECURITY_THRESHOLDS.failedLoginsPerIpPer15Min) await this.alert(`fail-ip:${e.ip}`, 900, 'security.credential_stuffing', `${n} failed sign-ins from one address in 15 minutes`, e);
      }
      const failed = Number((e.metadata as { failed?: number } | undefined)?.failed ?? 0);
      if (actor && failed === 5) await this.alert(`locked:${actor}`, 900, 'security.account_locked', 'An account was locked after 5 wrong passwords', e);
    }
    if (actor && e.action === 'auth.login' && e.ip) await this.checkNewLocation(actor, e);
  }

  /** First sign-in just records the address; later sign-ins from an address not seen in 90 days alert the person (and the Super Admin for staff). */
  private async checkNewLocation(userId: string, e: AuditEntry) {
    const key = `secmon:ips:${userId}`;
    const known = await this.redis.scard(key);
    const added = await this.redis.sadd(key, e.ip!);
    await this.redis.expire(key, KNOWN_IP_DAYS * 86_400);
    if (known === 0 || added === 0) return;
    const when = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
    await this.inbox.notifyUser(userId, {
      type: 'security.new_sign_in',
      title: 'New sign-in to your account',
      body: `Signed in from a new network on ${when}. If this wasn’t you, change your password and tell the clinic.`,
      dedupeKey: `new-sign-in:${e.ip}:${Date.now()}`,
    });
    if (e.actorRole && STAFF_ROLES.has(e.actorRole)) await this.alert(`ip:${userId}:${e.ip}`, 86_400, 'security.new_sign_in', 'Staff sign-in from a new network', e);
  }

  private async count(key: string, ttlSeconds: number) {
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.expire(key, ttlSeconds);
    return n;
  }

  private async alert(key: string, ttlSeconds: number, type: string, title: string, e: AuditEntry) {
    if ((await this.redis.set(`secmon:alerted:${key}`, '1', 'EX', ttlSeconds, 'NX')) !== 'OK') return;
    this.logger.warn(`${type}: actor=${e.actorId ?? '-'} role=${e.actorRole ?? '-'}`);
    const link = e.actorId ? `/admin/audit?actorId=${encodeURIComponent(e.actorId)}` : '/admin/audit';
    await this.audit.record({ action: 'security.alert', entityType: 'User', entityId: e.actorId ?? undefined, ip: e.ip, metadata: { type, title, trigger: e.action } });
    await this.inbox.notifyRoles(['SUPER_ADMIN'], { type, title: `Security: ${title}`, body: 'Open the audit log for details.', link, dedupeKey: `secmon:${key}:${Math.floor(Date.now() / (ttlSeconds * 1000))}` });
    await this.notifications.publishAdminEvent({
      type,
      title: `⚠ ${title}`,
      body: e.actorId ? `User ${e.actorId}${e.actorRole ? ` (${e.actorRole})` : ''} · see the audit log` : 'See the audit log',
      link,
    });
  }
}
