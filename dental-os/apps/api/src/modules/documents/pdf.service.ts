import { Global, Injectable, Module } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { env } from '../../config/env';

const INK = '#151A24';
const GOLD = '#B8935A';
const MUTED = '#6B7280';

/** Standard PDF fonts have no ₹ glyph, so documents use the ISO code. */
const inr = (paise: number) =>
  `INR ${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function render(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Producer: 'aesthetiq Dental OS' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

function letterhead(doc: PDFKit.PDFDocument, title: string) {
  const e = env();
  doc.fillColor(INK).font('Times-Roman').fontSize(22).text('äesthetiq', 50, 50, { continued: true }).fillColor(GOLD).text(' foundation');
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(e.CLINIC_NAME + (e.CLINIC_GSTIN ? `  ·  GSTIN ${e.CLINIC_GSTIN}` : ''), 50, 78);
  doc.moveTo(50, 98).lineTo(545, 98).strokeColor(GOLD).lineWidth(0.8).stroke();
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(13).text(title.toUpperCase(), 50, 112, { characterSpacing: 1.5 });
  doc.moveDown(0.6);
}

export interface PrescriptionDoc {
  issuedAt: Date;
  patient: { name: string; code: string; age?: number; gender: string };
  doctor: { name: string; qualifications: string[]; registrationNumber: string };
  allergies: string[];
  items: { drug: string; strength?: string | null; dosage: string; frequency: string; durationDays: number; instructions?: string | null }[];
  notes?: string | null;
}

export interface InvoiceDoc {
  number: string;
  issuedAt: Date;
  dueDate?: Date | null;
  patient: { name: string; code: string; address?: string };
  placeOfSupply?: string | null;
  items: { description: string; sacCode?: string | null; quantity: number; unitPricePaise: number; discountPaise: number; gstRate: number; totalPaise: number }[];
  totals: { taxable: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number; paid: number };
}

@Injectable()
export class PdfService {
  prescription(rx: PrescriptionDoc): Promise<Buffer> {
    return render((doc) => {
      letterhead(doc, 'Prescription');
      const y = doc.y;
      doc.font('Helvetica').fontSize(10).fillColor(INK);
      doc.text(`Patient: ${rx.patient.name} (${rx.patient.code})`, 50, y);
      doc.text(`${rx.patient.age != null ? `${rx.patient.age} y · ` : ''}${rx.patient.gender}`, 50);
      doc.text(`Date: ${rx.issuedAt.toLocaleDateString('en-IN', { timeZone: env().CLINIC_TIMEZONE })}`, 380, y, { align: 'right', width: 165 });
      doc.moveDown(0.8);
      if (rx.allergies.length) {
        doc.fillColor('#B42318').font('Helvetica-Bold').text(`Allergies: ${rx.allergies.join(', ')}`, 50).fillColor(INK);
        doc.moveDown(0.5);
      }
      doc.font('Times-Bold').fontSize(20).fillColor(GOLD).text('Rx', 50).fillColor(INK);
      rx.items.forEach((item, i) => {
        doc.moveDown(0.4);
        doc.font('Helvetica-Bold').fontSize(11).text(`${i + 1}. ${item.drug}${item.strength ? ` ${item.strength}` : ''}`);
        doc.font('Helvetica').fontSize(10).fillColor(MUTED)
          .text(`${item.dosage} · ${item.frequency} · ${item.durationDays} day${item.durationDays > 1 ? 's' : ''}${item.instructions ? ` · ${item.instructions}` : ''}`, { indent: 14 })
          .fillColor(INK);
      });
      if (rx.notes) {
        doc.moveDown(1).font('Helvetica-Oblique').fontSize(10).text(rx.notes);
      }
      doc.moveDown(3);
      doc.font('Helvetica-Bold').fontSize(10).text(rx.doctor.name, { align: 'right' });
      doc.font('Helvetica').fontSize(8.5).fillColor(MUTED)
        .text(rx.doctor.qualifications.join(', '), { align: 'right' })
        .text(`Reg. No. ${rx.doctor.registrationNumber}`, { align: 'right' });
      doc.fontSize(7.5).text('Digitally issued via äesthetiq Dental OS. Verify authenticity with the clinic.', 50, 780, { align: 'center', width: 495 });
    });
  }

  invoice(inv: InvoiceDoc): Promise<Buffer> {
    return render((doc) => {
      letterhead(doc, 'Tax Invoice');
      const y = doc.y;
      doc.font('Helvetica').fontSize(10).fillColor(INK)
        .text(`Bill to: ${inv.patient.name}`, 50, y)
        .text(`Patient ID: ${inv.patient.code}`)
        .text(inv.patient.address ?? '');
      doc.text(`Invoice No: ${inv.number}`, 330, y, { width: 215, align: 'right' })
        .text(`Date: ${inv.issuedAt.toLocaleDateString('en-IN', { timeZone: env().CLINIC_TIMEZONE })}`, { width: 215, align: 'right' })
        .text(inv.placeOfSupply ? `Place of supply: ${inv.placeOfSupply}` : '', { width: 215, align: 'right' });
      doc.moveDown(1.5);

      const cols = [50, 255, 305, 345, 420, 465];
      const header = ['Description', 'SAC', 'Qty', 'Rate', 'GST %', 'Amount'];
      let rowY = doc.y;
      doc.rect(50, rowY - 4, 495, 18).fill('#F6F3EE').fillColor(INK).font('Helvetica-Bold').fontSize(9);
      header.forEach((h, i) => doc.text(h, cols[i], rowY, { width: i === 0 ? 200 : 75, align: i >= 2 ? 'right' : 'left' }));
      doc.font('Helvetica').fontSize(9);
      rowY += 20;
      for (const it of inv.items) {
        const cells = [it.description, it.sacCode ?? '', String(it.quantity), inr(it.unitPricePaise), `${it.gstRate}`, inr(it.totalPaise)];
        cells.forEach((c, i) => doc.text(c, cols[i], rowY, { width: i === 0 ? 200 : 75, align: i >= 2 ? 'right' : 'left' }));
        rowY += 18;
      }
      doc.moveTo(50, rowY).lineTo(545, rowY).strokeColor('#E5E0D6').stroke();
      rowY += 10;
      const line = (label: string, value: string, bold = false) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9.5);
        doc.text(label, 330, rowY, { width: 120, align: 'right' }).text(value, 455, rowY, { width: 90, align: 'right' });
        rowY += bold ? 20 : 15;
      };
      line('Taxable value', inr(inv.totals.taxable));
      if (inv.totals.igst) line('IGST', inr(inv.totals.igst));
      else {
        line('CGST', inr(inv.totals.cgst));
        line('SGST', inr(inv.totals.sgst));
      }
      if (inv.totals.roundOff) line('Round off', inr(inv.totals.roundOff));
      line('Total', inr(inv.totals.total), true);
      line('Paid', inr(inv.totals.paid));
      line('Balance due', inr(inv.totals.total - inv.totals.paid), true);
      doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
        .text('Healthcare services by a clinical establishment are exempt from GST (SAC 9993). GST is charged only on cosmetic procedures.', 50, 760, { width: 495, align: 'center' })
        .text('This is a computer-generated invoice and does not require a signature.', { width: 495, align: 'center' });
    });
  }
}

@Global()
@Module({ providers: [PdfService], exports: [PdfService] })
export class DocumentsModule {}
