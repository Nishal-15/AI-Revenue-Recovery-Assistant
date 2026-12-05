/**
 * Scrubs secrets and personal data from text before it is logged or sent to error monitoring
 * (Sentry). Logs and error reports should carry ids and request ids, never PHI or credentials.
 */
const RULES: [RegExp, string][] = [
  // credentials inside connection strings: scheme://user:password@host
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@]+@/gi, '$1[redacted]@'],
  // bearer / basic auth headers and JWTs
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[jwt]'],
  // provider keys
  [/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}\b/g, '[key]'],
  [/\bsb_(secret|publishable)_[A-Za-z0-9_-]{8,}\b/g, '[key]'],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[key]'],
  // key=value secrets in query strings, JSON or messages
  [/\b(password|passwd|secret|token|api[_-]?key|authorization|otp)(["']?\s*[:=]\s*["']?)[^\s"',&}]+/gi, '$1$2[redacted]'],
  // email addresses
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]'],
  // phone numbers (E.164 or 10+ digits, with spaces or dashes)
  [/\+?\d[\d\s-]{8,}\d/g, '[phone]'],
];

export function redact(text: string): string {
  let out = text;
  for (const [re, sub] of RULES) out = out.replace(re, sub);
  return out;
}

/** Deep version for structured data (Sentry events, request bodies). Keys that look secret are dropped. */
export function redactDeep<T>(value: T, depth = 0): T {
  if (depth > 8) return value;
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = /pass|secret|token|cookie|authorization|otp|signature|key/i.test(k) ? '[redacted]' : redactDeep(v, depth + 1);
    }
    return out as T;
  }
  return value;
}
