import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env';

/**
 * Application-level AES-256-GCM for the most sensitive columns (TOTP secrets).
 * Storage-level encryption (RDS + KMS) covers everything else at rest.
 * Format: v1.<iv b64>.<tag b64>.<ciphertext b64>
 */
export function encryptField(plaintext: string): string {
  const key = Buffer.from(env().FIELD_ENCRYPTION_KEY, 'base64');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
}

/** The current key first, then the previous one during a key rotation. */
export function encryptionKeys(): Buffer[] {
  const e = env();
  return [e.FIELD_ENCRYPTION_KEY, e.FIELD_ENCRYPTION_KEY_PREVIOUS].filter((k): k is string => !!k).map((k) => Buffer.from(k, 'base64'));
}

export function decryptField(payload: string): string {
  const [version, iv, tag, ct] = payload.split('.');
  if (version !== 'v1') throw new Error('Unsupported ciphertext version');
  let lastError: unknown;
  // GCM authenticates: the wrong key fails loudly instead of returning garbage.
  for (const key of encryptionKeys()) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(ct, 'base64')), decipher.final()]).toString('utf8');
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Could not decrypt');
}

/** True if this ciphertext was written with the current key (re-encryption skips it). */
export function isCurrentKey(payload: string): boolean {
  const [, iv, tag, ct] = payload.split('.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(env().FIELD_ENCRYPTION_KEY, 'base64'), Buffer.from(iv!, 'base64'));
    decipher.setAuthTag(Buffer.from(tag!, 'base64'));
    decipher.update(Buffer.from(ct!, 'base64'));
    decipher.final();
    return true;
  } catch {
    return false;
  }
}
