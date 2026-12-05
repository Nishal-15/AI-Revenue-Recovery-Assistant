/**
 * Input sanitisation applied to every validated request (ZodPipe), before the schema runs.
 *
 * Output encoding stays the main XSS defence: React escapes everything it renders, emails escape
 * with escapeHtml (notifications/templates.ts), PDFs draw plain text and SQL is parameterised
 * (Prisma / tagged $queryRaw). This step removes what no field legitimately needs and what can
 * disguise text in places that don't escape it the same way (PDFs, WhatsApp, SMS, CSV exports):
 *  - C0/C1 control characters (keeps tab, newline, carriage return);
 *  - Unicode bidirectional overrides and isolates ("Trojan Source" style spoofing);
 *  - object keys that could pollute prototypes.
 * Zero-width joiners stay: Indian scripts and emoji need them. Text is NFC-normalised so the same
 * name always compares and searches the same way.
 */

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const BIDI = /[‪-‮⁦-⁩]/g;
const MAX_DEPTH = 12;

export function sanitizeText(value: string): string {
  return value.normalize('NFC').replace(CONTROL, '').replace(BIDI, '');
}

/** Deep-cleans strings in request bodies and queries; other values pass through unchanged. */
export function sanitizeInput<T>(value: T, depth = 0): T {
  if (depth > MAX_DEPTH) return value;
  if (typeof value === 'string') return sanitizeText(value) as T;
  if (Array.isArray(value)) return value.map((v) => sanitizeInput(v, depth + 1)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // Prototype-pollution keys are dropped outright.
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[sanitizeText(k)] = sanitizeInput(v, depth + 1);
    }
    return out as T;
  }
  return value;
}
