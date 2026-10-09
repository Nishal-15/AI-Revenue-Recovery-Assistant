/**
 * Creates the FIRST Super Admin account — interactively, from a terminal on a
 * machine that already has database access. Nothing is hardcoded and the
 * password is never echoed or logged.
 *
 *   npm run admin:create
 *
 * Refuses to run once a Super Admin exists (create further staff from the
 * Staff page inside Dental OS). The new admin must enrol in two-factor
 * authentication at first sign-in.
 */
import { registerPatientSchema } from '@aesthetiq/shared';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { createInterface } from 'node:readline';
import { AuditService } from '../src/modules/audit/audit.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const ARGON = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

// One readline for the whole session (separate interfaces would drop buffered input).
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let muted = false;
// Suppress echo of typed characters while a password is being entered.
const rlOut = rl as unknown as { _writeToOutput: (s: string) => void };
const writeOriginal = rlOut._writeToOutput.bind(rl);
rlOut._writeToOutput = (s: string) => {
  if (!muted) writeOriginal(s);
};

// Buffered line reader: works for an interactive terminal and for piped input.
const lines = rl[Symbol.asyncIterator]();

async function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question);
  muted = hidden;
  const next = await lines.next();
  muted = false;
  if (hidden) process.stdout.write('\n');
  if (next.done) throw new Error('Input ended before all answers were given');
  return String(next.value).trim();
}

async function main() {
  const prisma = new PrismaClient();
  try {
    if (await prisma.user.count({ where: { role: 'SUPER_ADMIN' } })) {
      console.error('A Super Admin already exists. Sign in and add staff from the Staff page instead.');
      process.exitCode = 1;
      return;
    }
    console.log('Create the first Dental OS Super Admin\n');
    const email = (await ask('Email: ')).toLowerCase();
    const firstName = await ask('First name: ');
    const lastName = await ask('Last name: ');
    const password = await ask('Password (min 12 chars, upper, lower, number): ', true);
    const confirm = await ask('Confirm password: ', true);
    if (password !== confirm) throw new Error('Passwords do not match');

    // Reuse the shared validation rules (email format + password policy).
    const check = registerPatientSchema.pick({ email: true, password: true, firstName: true, lastName: true }).safeParse({ email, password, firstName, lastName });
    if (!check.success) throw new Error(check.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
    if (await prisma.user.findUnique({ where: { email } })) throw new Error('An account with that email already exists');

    const user = await prisma.user.create({
      data: {
        email,
        firstName,
        lastName,
        role: 'SUPER_ADMIN',
        passwordHash: await argon2.hash(password, ARGON),
        staffProfile: { create: { designation: 'Practice Owner' } },
      },
    });
    // Recorded through the normal hash-chained audit trail.
    await new AuditService(prisma as unknown as PrismaService).record({
      action: 'admin.bootstrap',
      actorId: user.id,
      actorRole: 'SUPER_ADMIN',
      entityType: 'User',
      entityId: user.id,
      metadata: { via: 'cli' },
    });
    console.log(`\nSuper Admin ${email} created. Sign in at the portal; you'll be asked to set up two-factor authentication.`);
  } catch (err) {
    console.error(`\nNot created: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    rl.close();
    await prisma.$disconnect();
  }
}

void main();
