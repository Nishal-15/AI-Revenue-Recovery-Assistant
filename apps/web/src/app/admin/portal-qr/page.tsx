'use client';

import { can } from '@aesthetiq/shared';
import { Download, Printer, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { portalUrl, site } from '@/lib/site-config';
import { useAuth } from '@/stores/auth-store';

/** Where the code points: the patient sign-in page (it links to registration for new patients). */
const target = () => `${portalUrl}/patient/login?ref=qr`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function download(href: string, name: string) {
  Object.assign(document.createElement('a'), { href, download: name }).click();
}

/**
 * A QR code for the reception desk, waiting room or appointment cards: patients scan it to open
 * the patient portal (sign in, or register as a new patient). Super Admin and front desk.
 */
export default function PortalQrPage() {
  const role = useAuth((s) => s.user!.role);
  const url = useMemo(target, []);
  const [svg, setSvg] = useState<string>();

  useEffect(() => {
    // High error correction so a slightly worn or smudged print still scans.
    void QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'H', margin: 1, color: { dark: '#0b111c', light: '#ffffff' } }).then(setSvg);
  }, [url]);

  if (!can(role, 'patient:create')) return <EmptyState title="Not permitted" description="Your role can’t print the portal QR code." />;

  const printPoster = () => {
    if (!svg) return;
    const w = window.open('', '_blank', 'width=720,height=960');
    if (!w) return;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Patient portal QR</title>
<style>
  @page { size: A5; margin: 14mm; }
  body { margin: 0; font-family: Georgia, 'Times New Roman', serif; color: #0b111c; text-align: center; }
  .eyebrow { font: 600 11px/1 'Segoe UI', Arial, sans-serif; letter-spacing: .28em; text-transform: uppercase; color: #6f5530; margin: 8mm 0 4mm; }
  h1 { font-weight: 500; font-size: 30px; margin: 0 0 3mm; }
  p { font: 14px/1.5 'Segoe UI', Arial, sans-serif; color: #334055; margin: 0 auto; max-width: 110mm; }
  .qr { width: 80mm; margin: 8mm auto; padding: 4mm; border: 1px solid #e3dbcd; border-radius: 6mm; }
  .qr svg { width: 100%; height: auto; display: block; }
  .steps { text-align: left; display: inline-block; margin-top: 2mm; }
  .url { font: 12px 'Segoe UI', Arial, sans-serif; color: #6b7487; margin-top: 6mm; word-break: break-all; }
</style></head><body>
  <div class="eyebrow">${escapeHtml(site.name)}</div>
  <h1>Your patient portal</h1>
  <p>Scan with your phone camera to request a visit, see your appointments and set reminders.</p>
  <div class="qr">${svg}</div>
  <p class="steps">1. Open your camera and point it at the code<br>2. Tap the link that appears<br>3. Sign in, or choose “Register” if you are new</p>
  <div class="url">${escapeHtml(url.replace(/\?.*$/, ''))}</div>
</body></html>`);
    w.document.close();
    w.focus();
    w.print();
  };

  return (
    <>
      <PageTitle
        title="Patient portal QR code"
        subtitle="Print it for the reception desk, the waiting room or appointment cards. Patients scan it to sign in or register."
        actions={
          <Button variant="ink" size="sm" onClick={printPoster} disabled={!svg}>
            <Printer /> Print poster
          </Button>
        }
      />
      <Card className="mx-auto max-w-md p-8 text-center">
        <p className="text-[0.65rem] font-semibold tracking-[0.28em] text-champagne-700 uppercase">{site.name}</p>
        <h2 className="mt-2 font-display text-3xl text-ink-900">Your patient portal</h2>
        <p className="mt-2 text-sm text-ink-500">Scan with your phone camera to request a visit, see your appointments and set reminders.</p>
        <div className="mx-auto mt-6 w-64 rounded-3xl border border-porcelain-300 bg-white p-4">
          {svg ? (
            // eslint-disable-next-line react/no-danger -- SVG generated locally by the qrcode library from our own URL
            <div role="img" aria-label={`QR code linking to ${url}`} className="[&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
          ) : (
            <Skeleton className="aspect-square w-full" />
          )}
        </div>
        <p className="mt-4 text-xs break-all text-ink-400">{url.replace(/\?.*$/, '')}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" disabled={!svg} onClick={() => void QRCode.toDataURL(url, { errorCorrectionLevel: 'H', width: 1024, margin: 2 }).then((png) => download(png, 'patient-portal-qr.png'))}>
            <Download /> PNG
          </Button>
          <Button variant="outline" size="sm" disabled={!svg} onClick={() => svg && download(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), 'patient-portal-qr.svg')}>
            <QrCode /> SVG
          </Button>
        </div>
      </Card>
    </>
  );
}
