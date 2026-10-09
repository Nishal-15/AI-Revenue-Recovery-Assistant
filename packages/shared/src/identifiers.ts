/**
 * Patient IDs: AF-<year>-<6-digit sequence>, e.g. AF-2026-000001.
 * The sequence resets every calendar year (clinic timezone) and is allocated
 * atomically in Postgres (see PatientCodeService).
 *
 * Invoice numbers: AF/<FY>/<6-digit sequence>, e.g. AF/2627/000123 for FY 2026-27.
 * GST rules require consecutive serial numbers unique per financial year and
 * at most 16 characters — this format is 14.
 */

export const PATIENT_CODE_PREFIX = 'AF';
export const PATIENT_CODE_PATTERN = /^AF-(\d{4})-(\d{6})$/;

export function formatPatientCode(year: number, sequence: number): string {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error('Invalid year');
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999_999) {
    throw new Error('Patient sequence out of range (1–999999)');
  }
  return `${PATIENT_CODE_PREFIX}-${year}-${String(sequence).padStart(6, '0')}`;
}

export function parsePatientCode(code: string): { year: number; sequence: number } | null {
  const m = PATIENT_CODE_PATTERN.exec(code.trim().toUpperCase());
  if (!m) return null;
  return { year: Number(m[1]), sequence: Number(m[2]) };
}

/** Indian financial year (April–March) label, e.g. 2026-10-08 → "2627". */
export function financialYearLabel(date: Date, timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' })
    .formatToParts(date)
    .reduce<Record<string, string>>((acc, p) => ((acc[p.type] = p.value), acc), {});
  const year = Number(parts.year);
  const month = Number(parts.month);
  const start = month >= 4 ? year : year - 1;
  return `${String(start % 100).padStart(2, '0')}${String((start + 1) % 100).padStart(2, '0')}`;
}

export function formatInvoiceNumber(fyLabel: string, sequence: number): string {
  return `AF/${fyLabel}/${String(sequence).padStart(6, '0')}`;
}
