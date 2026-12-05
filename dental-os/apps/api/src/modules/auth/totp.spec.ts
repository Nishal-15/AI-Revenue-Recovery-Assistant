import { base32Decode, base32Encode, generateTotpSecret, hotp, totp, verifyTotp } from './totp';

// RFC 6238 Appendix B — SHA1 seed "12345678901234567890"
const seed = Buffer.from('12345678901234567890', 'ascii');
const seedB32 = base32Encode(seed);

describe('TOTP', () => {
  it('round-trips base32', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
  });

  it('matches RFC 6238 test vectors', () => {
    expect(hotp(seed, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(hotp(seed, Math.floor(1111111109 / 30), 8)).toBe('07081804');
    expect(hotp(seed, Math.floor(1234567890 / 30), 8)).toBe('89005924');
    expect(totp(seedB32, 59_000)).toBe('287082');
  });

  it('accepts ±1 step of drift and rejects others', () => {
    const secret = generateTotpSecret();
    const now = 1_760_000_000_000;
    expect(verifyTotp(secret, totp(secret, now - 30_000), now)).not.toBeNull();
    expect(verifyTotp(secret, totp(secret, now - 120_000), now)).toBeNull();
    expect(verifyTotp(secret, 'abc123', now)).toBeNull();
  });
});
