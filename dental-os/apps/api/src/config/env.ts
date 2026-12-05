import { z } from 'zod';

/**
 * Environment is validated once at boot — the process refuses to start with a
 * weak or missing secret rather than failing later in a request.
 */
const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  APP_URL: z.url().default('http://localhost:3000'),
  /** Public website (apps/site): used for "book again" links sent to patients. */
  WEBSITE_URL: z.url().default('http://localhost:3001'),
  API_URL: z.url().default('http://localhost:4000'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),

  DATABASE_URL: z.string().min(1),
  /** Optional in development: empty → in-memory Redis (single process, no delayed job queue). Required in production. */
  REDIS_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  DIRECT_URL: z.string().optional(),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be ≥ 32 chars'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().default(900),
  JWT_MFA_SECRET: z.string().min(32),
  /** Patient sessions: absolute lifetime from sign-in (refreshing does not extend it). */
  REFRESH_TTL_DAYS: z.coerce.number().default(14),
  /** Staff sessions: absolute lifetime from sign-in — staff sign in (with a code) at least once a day. */
  /** Run reminders / daily summary every minute (default on). Test harnesses turn it off and trigger runs explicitly. */
  NOTIFICATION_JOBS_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  STAFF_SESSION_HOURS: z.coerce.number().int().min(1).max(72).default(12),
  /** Optional: send this value in the x-health-token header to get detailed /health/ready output in production. */
  HEALTH_TOKEN: z.string().min(24).optional(),
  /** 32-byte key, base64 — AES-256-GCM for field-level encryption (MFA secrets) */
  FIELD_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'FIELD_ENCRYPTION_KEY must be 32 bytes base64'),
  /**
   * Key rotation: the key that was in FIELD_ENCRYPTION_KEY before the current one. Everything new is
   * encrypted with the current key; data written with this one still decrypts. Remove it once
   * `npm run keys:reencrypt` has re-encrypted everything (docs/13-security.md → Key rotation).
   */
  FIELD_ENCRYPTION_KEY_PREVIOUS: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'FIELD_ENCRYPTION_KEY_PREVIOUS must be 32 bytes base64')
    .optional(),

  CLINIC_TIMEZONE: z.string().default('Asia/Kolkata'),
  CLINIC_STATE_CODE: z.string().length(2).default('33'), // GST state code — 33 = Tamil Nadu
  CLINIC_GSTIN: z.string().optional(),
  CLINIC_NAME: z.string().default('äesthetiq foundation'),
  CLINIC_PHONE: z.string().default('+91 81900 27273'),
  /** printed in confirmations and reminders */
  CLINIC_ADDRESS: z.string().default('475, Kilpauk Garden Road, Aspiran Garden Colony, Kilpauk, Chennai, Tamil Nadu 600010'),
  ADMIN_ALERT_EMAIL: z.string().optional(),

  // Storage
  /** 'local' = encrypted files on this server's disk (single server / development); 's3' = S3 or Supabase Storage (S3 protocol). */
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  /** Folder for STORAGE_DRIVER=local. Default: <repo>/storage/files */
  STORAGE_DIR: z.string().optional(),
  S3_REGION: z.string().default('ap-south-1'),
  S3_BUCKET: z.string().default('aesthetiq-medical'),
  S3_ENDPOINT: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool,
  S3_KMS_KEY_ID: z.string().optional(),
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().default(3310),
  /** 'clamav' scans in-process via clamd; 'external' waits for the S3 malware-scan webhook */
  MALWARE_SCAN_MODE: z.enum(['clamav', 'external', 'disabled']).default('clamav'),
  MALWARE_WEBHOOK_SECRET: z.string().optional(),

  // Messaging
  NOTIFICATIONS_DRY_RUN: bool,
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().default('v21.0'),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  SMS_PROVIDER: z.enum(['msg91', 'twilio', 'console']).default('console'),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_SENDER_ID: z.string().default('AESTHQ'),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM: z.string().optional(),
  EMAIL_PROVIDER: z.enum(['ses', 'smtp', 'console']).default('smtp'),
  EMAIL_FROM: z.string().default('äesthetiq foundation <care@aesthetiq.example>'),
  SMTP_URL: z.string().default('smtp://localhost:1025'),

  /** Base URL of the HIPAA/DPDP-suitable video provider rooms (Daily, Whereby Embedded…) */
  VIDEO_ROOM_BASE_URL: z.string().optional(),

  // Payments
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  // AI
  /** Google Gemini API key (Google AI Studio). Use a paid-tier project: free-tier prompts may be used to improve Google's models. */
  GEMINI_API_KEY: z.string().optional(),
  /** Budget default: the flash-lite tier. */
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  /**
   * Set to true once the Gemini project is on the paid tier (Google's terms: prompts are not used for
   * training) and the clinic's data-processing terms cover it. Production refuses to start with any
   * AI feature on until this is confirmed, because chats can contain patient information.
   */
  AI_DATA_PROCESSING_AGREEMENT: bool,
  AI_RECEPTIONIST_ENABLED: bool,
  /** Booking assistant inside the patient portal (needs ANTHROPIC_API_KEY). */
  AI_PORTAL_ASSISTANT_ENABLED: bool,
  /** Voice booking agent (Gemini Live): staff can try it in the portal; phone calls come in a later phase. */
  AI_VOICE_AGENT_ENABLED: bool,
  /** A Gemini Live native-audio model (speaks Tamil, English and Hindi). */
  GEMINI_LIVE_MODEL: z.string().default('gemini-2.5-flash-native-audio-preview-12-2025'),
  /** The Live preview models are served on v1alpha. */
  GEMINI_LIVE_API_VERSION: z.string().default('v1alpha'),
  /**
   * Thinking tokens per reply. 0 (off) answers faster and, in testing, avoided the preview model's
   * intermittent "1007" disconnects; raise it only if the agent's reasoning falls short.
   */
  GEMINI_LIVE_THINKING_BUDGET: z.coerce.number().int().min(0).max(8192).default(0),
  /** Prebuilt voice for the agent. */
  GEMINI_LIVE_VOICE: z.string().default('Kore'),
  /** Hard cap per call, in seconds (cost control). */
  AI_VOICE_MAX_CALL_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
  /** Silence (ms) after which the caller is taken to have finished speaking. Lower answers faster; too low cuts people off. */
  AI_VOICE_SILENCE_MS: z.coerce.number().int().min(250).max(2000).default(500),
  /** Calls at once per API instance (cost and load control). */
  AI_VOICE_MAX_CONCURRENT: z.coerce.number().int().min(1).max(50).default(4),

  /**
   * "Sign in with Google" (optional): the OAuth 2.0 *Web* client ID from Google Cloud Console.
   * The portal needs the same value as NEXT_PUBLIC_GOOGLE_CLIENT_ID. Without it the button is hidden.
   */
  GOOGLE_CLIENT_ID: z.string().min(20).optional(),

  // Revenue Recovery module (optional). Same Supabase project as DATABASE_URL.
  // Without these the "Revenue recovery" page explains it isn't set up; nothing else changes.
  /** https://<project-ref>.supabase.co */
  SUPABASE_URL: z.url().optional(),
  /** Publishable (anon) key — public by design; Row Level Security limits what it can read. */
  SUPABASE_ANON_KEY: z.string().min(20).optional(),
  /** Secret (service_role) key — server only. Used to create the staff member's Revenue Recovery sign-in. */
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),

  // Compliance
  /** Indian Dental Council guidance: retain records ≥ 3 years; many clinics keep 7–10. */
  RECORD_RETENTION_YEARS: z.coerce.number().int().min(3).default(10),
  AI_TRANSCRIPT_RETENTION_DAYS: z.coerce.number().int().min(1).default(90),
});

export type Env = z.infer<typeof schema>;

/** Settings that are acceptable in development but never on the public internet. */
export function productionProblems(e: Env): string[] {
  const p: string[] = [];
  const https = (u: string) => /^https:\/\//.test(u.trim());
  if (!e.REDIS_URL) p.push('REDIS_URL: required (rate limits, sign-in codes, locks and queues must be shared across instances)');
  else if (!/^rediss:\/\//.test(e.REDIS_URL)) p.push('REDIS_URL: use the TLS address (rediss://…), e.g. Upstash Redis');
  if (e.EMAIL_PROVIDER === 'console') p.push('EMAIL_PROVIDER: must be smtp or ses — staff sign-in codes are emailed');
  if (e.NOTIFICATIONS_DRY_RUN) p.push('NOTIFICATIONS_DRY_RUN: must be false');
  if (e.STORAGE_DRIVER === 'local' && !e.STORAGE_DIR) p.push('STORAGE_DRIVER: use s3 (Supabase Storage), or set STORAGE_DIR to a persistent disk');
  if (e.MALWARE_SCAN_MODE === 'disabled') p.push('MALWARE_SCAN_MODE: uploads must be virus-scanned');
  if (e.MALWARE_SCAN_MODE === 'external') p.push('MALWARE_SCAN_MODE: external scanning is not supported for API uploads — use clamav');
  if (e.MALWARE_SCAN_MODE === 'clamav' && !e.CLAMAV_HOST) p.push('CLAMAV_HOST: required for MALWARE_SCAN_MODE=clamav');
  if (!https(e.APP_URL)) p.push('APP_URL: must be https://');
  const origins = e.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  if (!origins.length || origins.some((o) => !https(o) || o.includes('*'))) p.push('CORS_ORIGINS: list exact https:// origins only (no wildcards, no http)');
  if (e.JWT_ACCESS_SECRET === e.JWT_MFA_SECRET) p.push('JWT_MFA_SECRET: must differ from JWT_ACCESS_SECRET');
  if (/aesthetiq_local_only|change[-_]?me/i.test(`${e.DATABASE_URL} ${e.JWT_ACCESS_SECRET} ${e.JWT_MFA_SECRET}`)) p.push('Secrets/DATABASE_URL: still contain development placeholder values');
  if (!/sslmode=(require|verify-ca|verify-full)/.test(e.DATABASE_URL)) p.push('DATABASE_URL: add sslmode=require');
  if (e.SUPABASE_URL && !https(e.SUPABASE_URL)) p.push('SUPABASE_URL: must be https://');
  if (e.GEMINI_API_KEY && (e.AI_RECEPTIONIST_ENABLED || e.AI_PORTAL_ASSISTANT_ENABLED || e.AI_VOICE_AGENT_ENABLED) && !e.AI_DATA_PROCESSING_AGREEMENT) {
    p.push('AI_DATA_PROCESSING_AGREEMENT: confirm the Gemini project is on the paid tier (no training on prompts) before patient chats are switched on');
  }
  return p;
}

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  // A blank line in .env (KEY=) means "not set": the default applies and optional settings stay off.
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  • ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    const problems = productionProblems(parsed.data);
    if (problems.length) throw new Error(`Unsafe production configuration — refusing to start:\n${problems.map((p) => `  • ${p}`).join('\n')}`);
  }
  cached = parsed.data;
  return cached;
}

/** True when a real Redis is configured; false → in-memory fallback for local development. */
export const redisEnabled = () => !!env().REDIS_URL;

export const isProd = () => env().NODE_ENV === 'production';
