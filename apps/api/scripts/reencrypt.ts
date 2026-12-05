/**
 * Key rotation, step 2: re-encrypt everything written with FIELD_ENCRYPTION_KEY_PREVIOUS using the
 * current FIELD_ENCRYPTION_KEY: patient files in storage and encrypted columns (MFA secrets).
 *
 *   npm run keys:reencrypt            (reads ../../.env; run with both keys set)
 *
 * Safe to re-run: anything already on the current key is skipped. When it reports 0 left on the old
 * key, remove FIELD_ENCRYPTION_KEY_PREVIOUS from every environment and destroy the old key.
 */
import { PrismaClient } from '@prisma/client';
import { decryptField, encryptField, isCurrentKey } from '../src/common/field-encryption';
import { StorageService } from '../src/modules/files/storage.service';

async function main() {
  if (!process.env.FIELD_ENCRYPTION_KEY_PREVIOUS) throw new Error('Set FIELD_ENCRYPTION_KEY_PREVIOUS (the old key) as well as the new FIELD_ENCRYPTION_KEY.');
  const prisma = new PrismaClient();
  const storage = new StorageService();
  let files = 0;
  let filesRewritten = 0;
  let failures = 0;
  try {
    let cursor: string | undefined;
    for (;;) {
      const batch = await prisma.medicalFile.findMany({ take: 200, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}), orderBy: { id: 'asc' }, select: { id: true, s3Key: true, deletedAt: true } });
      if (!batch.length) break;
      for (const f of batch) {
        cursor = f.id;
        if (f.deletedAt) continue;
        files++;
        try {
          if (await storage.reencrypt(f.s3Key)) filesRewritten++;
        } catch (err) {
          failures++;
          console.error(`file ${f.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    const users = await prisma.user.findMany({ where: { mfaSecretEnc: { not: null } }, select: { id: true, mfaSecretEnc: true } });
    let fieldsRewritten = 0;
    for (const u of users) {
      if (!u.mfaSecretEnc || isCurrentKey(u.mfaSecretEnc)) continue;
      await prisma.user.update({ where: { id: u.id }, data: { mfaSecretEnc: encryptField(decryptField(u.mfaSecretEnc)) } });
      fieldsRewritten++;
    }
    console.log(`Files checked: ${files} · re-encrypted: ${filesRewritten} · failed: ${failures}`);
    console.log(`Encrypted fields re-encrypted: ${fieldsRewritten} of ${users.length}`);
    if (failures) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
