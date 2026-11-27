#!/usr/bin/env node
/**
 * Creates a fresh .env for a new computer from .env.example, with NEW random secrets.
 * It never overwrites an existing .env. Afterwards, put your own database addresses in
 * DATABASE_URL and DIRECT_URL (see TESTING.md).
 *
 *   node scripts/make-env.mjs
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, '.env');
if (existsSync(target)) {
  console.log('.env already exists — left unchanged.');
  process.exit(0);
}

const secret = () => randomBytes(48).toString('base64url');
let text = readFileSync(join(root, '.env.example'), 'utf8');
text = text.replace(/^(JWT_[A-Z_]*SECRET)=.*$/gm, (_, k) => `${k}=${secret()}`);
text = text.replace(/^FIELD_ENCRYPTION_KEY=.*$/m, `FIELD_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`);
text = text.replace(/^(HEALTH_TOKEN)=.*$/m, (_, k) => `${k}=${secret()}`);
// Simplest local setup: no Redis (jobs run inside the API), sign-in codes printed in the API window.
text = text.replace(/^REDIS_URL=.*$/m, 'REDIS_URL=');
text = text.replace(/^EMAIL_PROVIDER=.*$/m, 'EMAIL_PROVIDER=console');
writeFileSync(target, text);
console.log('Created .env with new secrets. Next: put your database addresses in DATABASE_URL and DIRECT_URL.');
