import { ImageResponse } from 'next/og';

export const alt = 'äesthetiq foundation — luxury dentistry in Chennai';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: 'radial-gradient(circle at 80% 20%, #3a3220 0%, #0b111c 45%, #06090f 100%)', color: '#fcfbf8', fontFamily: 'Georgia, serif' }}>
        <div style={{ display: 'flex', fontSize: 34, letterSpacing: 2 }}>
          äesthetiq <span style={{ color: '#d4b87f', marginLeft: 12 }}>foundation</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 84, lineHeight: 1.02 }}>The art &amp; science</div>
          <div style={{ fontSize: 84, lineHeight: 1.02, color: '#e6d2a3', fontStyle: 'italic' }}>of an exceptional smile.</div>
        </div>
        <div style={{ display: 'flex', fontSize: 26, color: '#9aa1b0', fontFamily: 'Helvetica, Arial, sans-serif' }}>Smile design · Implants · Aligners · Microscope dentistry · Kilpauk, Chennai</div>
      </div>
    ),
    size,
  );
}
