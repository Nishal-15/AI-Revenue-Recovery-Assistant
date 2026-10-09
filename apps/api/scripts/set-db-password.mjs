/**
 * Replace the database password inside DATABASE_URL and DIRECT_URL in the root .env,
 * then test the connection. The password is typed hidden and never printed.
 *
 *   npm run db:password
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const envPath = fileURLToPath(new URL('../../../.env', import.meta.url));

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let muted = false;
const out = rl;
const write = out._writeToOutput.bind(rl);
out._writeToOutput = (s) => {
  if (!muted) write(s);
};
const lines = rl[Symbol.asyncIterator]();
async function askHidden(q) {
  process.stdout.write(q);
  muted = true;
  const n = await lines.next();
  muted = false;
  process.stdout.write('\n');
  return n.done ? '' : String(n.value);
}

const pw = await askHidden('New database password: ');
const again = await askHidden('Confirm: ');
rl.close();
if (!pw || pw !== again) {
  console.error('Passwords are empty or do not match. Nothing changed.');
  process.exit(1);
}

const encoded = encodeURIComponent(pw);
let env = readFileSync(envPath, 'utf8');
let replaced = 0;
env = env.replace(/^(DATABASE_URL|DIRECT_URL)=("?)(postgres(?:ql)?:\/\/[^:\/@]+:)[^@]*@/gm, (_m, key, q, prefix) => {
  replaced++;
  return `${key}=${q}${prefix}${encoded}@`;
});
if (replaced === 0) {
  console.error('No DATABASE_URL / DIRECT_URL with a password found in .env. Nothing changed.');
  process.exit(1);
}
writeFileSync(envPath, env);
console.log(`Updated the password in ${replaced} connection string(s).`);

// Test with the new values.
for (const m of env.matchAll(/^(DATABASE_URL|DIRECT_URL)="?([^"\r\n]*)"?/gm)) process.env[m[1]] = m[2];
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
try {
  await prisma.$queryRawUnsafe('SELECT 1');
  console.log('Connection OK with the new password.');
} catch (e) {
  console.error(`Connection failed (${e.code ?? 'error'}). Check the password was reset in Supabase and try again.`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
