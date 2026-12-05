// Fails the build if a server-only secret could reach browser code.
//
//   node scripts/check-frontend-secrets.mjs            (source only)
//   node scripts/check-frontend-secrets.mjs --built    (also scans .next build output)
//
// Rules:
//  - no NEXT_PUBLIC_* variable may be named like a secret (SERVICE_ROLE, SECRET, PRIVATE, PASSWORD, TOKEN, DATABASE);
//  - frontend source must not mention server-only variables (SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL, JWT_*_SECRET,
//    FIELD_ENCRYPTION_KEY, GEMINI_API_KEY, RAZORPAY_KEY_SECRET, WHATSAPP_APP_SECRET, …);
//  - built bundles must not contain secret-shaped values (Supabase secret keys, service_role JWTs, private keys).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const apps = ['apps/web', 'apps/site'];
const SERVER_ONLY = /\b(SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL|DIRECT_URL|JWT_ACCESS_SECRET|JWT_MFA_SECRET|FIELD_ENCRYPTION_KEY|GEMINI_API_KEY|RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET|WHATSAPP_APP_SECRET|WHATSAPP_ACCESS_TOKEN|AWS_SECRET_ACCESS_KEY|SMTP_URL|REDIS_URL|SENTRY_AUTH_TOKEN)\b/;
const SECRET_PUBLIC = /\bNEXT_PUBLIC_[A-Z0-9_]*(SERVICE_ROLE|SECRET|PRIVATE|PASSWORD|TOKEN|DATABASE)[A-Z0-9_]*\b/;
const SECRET_VALUES = [/\bsb_secret_[A-Za-z0-9_-]{10,}/, /"role"\s*:\s*"service_role"/, /-----BEGIN (RSA |EC )?PRIVATE KEY-----/, /\bsk_live_[A-Za-z0-9]{10,}/];
const built = process.argv.includes('--built');

const problems = [];
function walk(dir, visit) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.next-')) continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, visit);
    else if (/\.(tsx?|jsx?|mjs|json|html)$/.test(name) && st.size < 5_000_000) visit(full);
  }
}

for (const app of apps) {
  walk(path.join(root, app, 'src'), (file) => {
    const text = readFileSync(file, 'utf8');
    const rel = path.relative(root, file);
    if (SERVER_ONLY.test(text)) problems.push(`${rel}: mentions a server-only secret (${text.match(SERVER_ONLY)[0]})`);
    if (SECRET_PUBLIC.test(text)) problems.push(`${rel}: a NEXT_PUBLIC_ variable is named like a secret (${text.match(SECRET_PUBLIC)[0]})`);
  });
  if (built) {
    walk(path.join(root, app, '.next', 'static'), (file) => {
      const text = readFileSync(file, 'utf8');
      for (const re of SECRET_VALUES) if (re.test(text)) problems.push(`${path.relative(root, file)}: bundle contains a secret-shaped value (${re})`);
    });
  }
}

if (problems.length) {
  console.error(`✗ Server-only secrets could reach the browser:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`✓ No server-only secrets in frontend ${built ? 'source or bundles' : 'source'} (${apps.join(', ')})`);
