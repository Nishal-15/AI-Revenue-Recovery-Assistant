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
  REFRESH_TTL_DAYS: z.coerce.number().default(14),
  /** 32-byte key, base64 — AES-256-GCM for field-level encryption (MFA secrets) */
  FIELD_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'FIELD_ENCRYPTION_KEY must be 32 bytes base64'),

  CLINIC_TIMEZONE: z.string().default('Asia/Kolkata'),
  CLINIC_STATE_CODE: z.string().length(2).default('27'),
  CLINIC_GSTIN: z.string().optional(),
  CLINIC_NAME: z.string().default('äesthetiq foundation'),
  CLINIC_PHONE: z.string().default(''),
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
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-opus-5-5'),
  AI_RECEPTIONIST_ENABLED: bool,

  // Compliance
  /** Indian Dental Council guidance: retain records ≥ 3 years; many clinics keep 7–10. */
  RECORD_RETENTION_YEARS: z.coerce.number().int().min(3).default(10),
  AI_TRANSCRIPT_RETENTION_DAYS: z.coerce.number().int().min(1).default(90),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  • ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.REDIS_URL) {
    throw new Error(
      'Invalid environment configuration:\n  • REDIS_URL: required in production (queues, rate limits and locks must be shared across instances)',
    );
  }
  cached = parsed.data;
  return cached;
}

/** True when a real Redis is configured; false → in-memory fallback for local development. */
export const redisEnabled = () => !!env().REDIS_URL;

export const isProd = () => env().NODE_ENV === 'production';
