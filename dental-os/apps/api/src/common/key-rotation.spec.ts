import { randomBytes } from 'node:crypto';

const OLD = randomBytes(32).toString('base64');
const NEW = randomBytes(32).toString('base64');

process.env.DATABASE_URL = 'postgresql://test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(48);
process.env.JWT_MFA_SECRET = 'b'.repeat(48);

/** Loads field-encryption with a fresh env() cache for the given keys. */
function withKeys(current: string, previous?: string) {
  process.env.FIELD_ENCRYPTION_KEY = current;
  if (previous) process.env.FIELD_ENCRYPTION_KEY_PREVIOUS = previous;
  else delete process.env.FIELD_ENCRYPTION_KEY_PREVIOUS;
  let mod!: typeof import('./field-encryption');
  jest.isolateModules(() => {
    mod = require('./field-encryption');
  });
  return mod;
}

describe('Encryption key rotation', () => {
  it('keeps old data readable during a rotation and writes new data with the new key', () => {
    const before = withKeys(OLD);
    const secret = before.encryptField('JBSWY3DPEHPK3PXP');

    const rotating = withKeys(NEW, OLD);
    expect(rotating.decryptField(secret)).toBe('JBSWY3DPEHPK3PXP');
    expect(rotating.isCurrentKey(secret)).toBe(false);
    const rewritten = rotating.encryptField(rotating.decryptField(secret));
    expect(rotating.isCurrentKey(rewritten)).toBe(true);

    const after = withKeys(NEW);
    expect(after.decryptField(rewritten)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => after.decryptField(secret)).toThrow(); // old key removed → old ciphertext no longer readable
  });
});
