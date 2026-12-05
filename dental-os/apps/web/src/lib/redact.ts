/** Scrubs personal data and secrets from text sent to error monitoring (Sentry). */
const RULES: [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[jwt]'],
  [/\b(password|secret|token|api[_-]?key|otp)(["']?\s*[:=]\s*["']?)[^\s"',&}]+/gi, '$1$2[redacted]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]'],
  [/\+?\d[\d\s-]{8,}\d/g, '[phone]'],
];

export function redact(text: string): string {
  return RULES.reduce((out, [re, sub]) => out.replace(re, sub), text);
}
