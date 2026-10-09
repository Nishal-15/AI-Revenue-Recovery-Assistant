/**
 * GST-aware invoice maths. All money is integer paise to avoid float drift.
 *
 * India: healthcare services by a clinical establishment are GST-exempt
 * (SAC 9993, Notification 12/2017-CT(R)), but purely cosmetic procedures
 * (whitening, veneers for aesthetics, smile design) attract 18 %. Each
 * service carries its own rate; confirm the classification with your CA.
 *
 * Intra-state supply → CGST + SGST (half each). Inter-state → IGST.
 */

export interface LineInput {
  description: string;
  sacCode?: string;
  quantity: number;
  unitPricePaise: number;
  discountPaise?: number;
  /** GST rate in percent, e.g. 0, 5, 12, 18 */
  gstRate: number;
}

export interface LineTotals extends LineInput {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface InvoiceTotals {
  lines: LineTotals[];
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  interState: boolean;
}

export function computeInvoice(
  lines: LineInput[],
  opts: { clinicStateCode: string; placeOfSupplyStateCode?: string | null },
): InvoiceTotals {
  const interState =
    !!opts.placeOfSupplyStateCode && opts.placeOfSupplyStateCode !== opts.clinicStateCode;
  const computed: LineTotals[] = lines.map((l) => {
    if (l.quantity <= 0) throw new Error('Quantity must be positive');
    if (l.gstRate < 0 || l.gstRate > 28) throw new Error('Invalid GST rate');
    const gross = l.quantity * l.unitPricePaise;
    const discount = Math.min(gross, l.discountPaise ?? 0);
    const taxable = gross - discount;
    const tax = Math.round((taxable * l.gstRate) / 100);
    const cgst = interState ? 0 : Math.floor(tax / 2);
    const sgst = interState ? 0 : tax - cgst;
    const igst = interState ? tax : 0;
    return {
      ...l,
      discountPaise: discount,
      taxablePaise: taxable,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      totalPaise: taxable + tax,
    };
  });

  const sum = (f: (l: LineTotals) => number) => computed.reduce((s, l) => s + f(l), 0);
  const subtotal = sum((l) => l.quantity * l.unitPricePaise);
  const discount = sum((l) => l.discountPaise ?? 0);
  const taxable = sum((l) => l.taxablePaise);
  const cgst = sum((l) => l.cgstPaise);
  const sgst = sum((l) => l.sgstPaise);
  const igst = sum((l) => l.igstPaise);
  const exact = taxable + cgst + sgst + igst;
  const grand = Math.round(exact / 100) * 100; // round to the nearest rupee
  return {
    lines: computed,
    subtotalPaise: subtotal,
    discountPaise: discount,
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: igst,
    totalTaxPaise: cgst + sgst + igst,
    roundOffPaise: grand - exact,
    grandTotalPaise: grand,
    interState,
  };
}

/** Equal-instalment EMI schedule; the last instalment absorbs rounding. */
export function emiSchedule(
  principalPaise: number,
  months: number,
  firstDue: Date,
  annualInterestPercent = 0,
): { dueDate: Date; amountPaise: number }[] {
  if (months < 1 || months > 60) throw new Error('EMI tenure must be 1–60 months');
  const r = annualInterestPercent / 12 / 100;
  const monthly =
    r === 0
      ? Math.floor(principalPaise / months)
      : Math.round((principalPaise * r * (1 + r) ** months) / ((1 + r) ** months - 1));
  const total = r === 0 ? principalPaise : monthly * months;
  const out: { dueDate: Date; amountPaise: number }[] = [];
  for (let i = 0; i < months; i++) {
    const due = new Date(firstDue);
    due.setUTCMonth(due.getUTCMonth() + i);
    const amount = i === months - 1 ? total - monthly * (months - 1) : monthly;
    out.push({ dueDate: due, amountPaise: amount });
  }
  return out;
}

export function formatINR(paise: number, opts: { decimals?: boolean } = {}): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: opts.decimals ? 2 : 0,
    minimumFractionDigits: opts.decimals ? 2 : 0,
  }).format(paise / 100);
}

export const INDIAN_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};
