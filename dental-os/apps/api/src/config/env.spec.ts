import { productionProblems, type Env } from './env';

const safe = {
  NODE_ENV: 'production',
  REDIS_URL: 'rediss://red-x:6379',
  EMAIL_PROVIDER: 'smtp',
  NOTIFICATIONS_DRY_RUN: false,
  STORAGE_DRIVER: 's3',
  STORAGE_DIR: undefined,
  MALWARE_SCAN_MODE: 'clamav',
  CLAMAV_HOST: 'dentalos-clamav',
  APP_URL: 'https://app.clinic.in',
  CORS_ORIGINS: 'https://app.clinic.in,https://www.clinic.in',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  JWT_MFA_SECRET: 'b'.repeat(48),
  DATABASE_URL: 'postgresql://u:p@db.example.net:6543/postgres?pgbouncer=true&sslmode=require',
} as unknown as Env;

describe('productionProblems', () => {
  it('accepts a hardened configuration', () => {
    expect(productionProblems(safe)).toEqual([]);
  });

  it('flags every unsafe development default', () => {
    const problems = productionProblems({
      ...safe,
      REDIS_URL: undefined,
      EMAIL_PROVIDER: 'console',
      NOTIFICATIONS_DRY_RUN: true,
      STORAGE_DRIVER: 'local',
      MALWARE_SCAN_MODE: 'disabled',
      APP_URL: 'http://localhost:3000',
      CORS_ORIGINS: 'http://localhost:3000,*',
      JWT_MFA_SECRET: 'a'.repeat(48),
      DATABASE_URL: 'postgresql://aesthetiq:aesthetiq_local_only@localhost:5432/aesthetiq',
    } as unknown as Env).join('\n');
    for (const key of ['REDIS_URL', 'EMAIL_PROVIDER', 'NOTIFICATIONS_DRY_RUN', 'STORAGE_DRIVER', 'MALWARE_SCAN_MODE', 'APP_URL', 'CORS_ORIGINS', 'JWT_MFA_SECRET', 'placeholder', 'sslmode']) {
      expect(problems).toContain(key);
    }
  });

  it('requires a scanner host when ClamAV scanning is on', () => {
    expect(productionProblems({ ...safe, CLAMAV_HOST: undefined } as unknown as Env).join()).toContain('CLAMAV_HOST');
  });
});

describe('env()', () => {
  it('treats blank settings as not set (copying .env.example never breaks start-up)', () => {
    process.env.DATABASE_URL = 'postgresql://test';
    process.env.JWT_ACCESS_SECRET = 'a'.repeat(48);
    process.env.JWT_MFA_SECRET = 'b'.repeat(48);
    process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
    process.env.SUPABASE_URL = '';
    process.env.FIELD_ENCRYPTION_KEY_PREVIOUS = '';
    process.env.GEMINI_MODEL = '';
    let e!: Env;
    jest.isolateModules(() => {
      e = (require('./env') as typeof import('./env')).env();
    });
    expect(e.SUPABASE_URL).toBeUndefined();
    expect(e.FIELD_ENCRYPTION_KEY_PREVIOUS).toBeUndefined();
    expect(e.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
  });
});
