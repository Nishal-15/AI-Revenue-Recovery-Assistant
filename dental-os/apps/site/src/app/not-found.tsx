import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main id="main" className="flex min-h-screen flex-col items-center justify-center bg-ink-950 px-6 text-center text-porcelain-50 grain">
      <p className="eyebrow text-champagne-400">404</p>
      <h1 className="mt-4 text-6xl">This page has moved on.</h1>
      <p className="mt-4 max-w-md text-porcelain-200/70">The page you’re looking for doesn’t exist. Let us take you somewhere lovely instead.</p>
      <div className="mt-10 flex gap-3">
        <Button asChild variant="gold">
          <Link href="/">Return home</Link>
        </Button>
        <Button asChild variant="outline-light">
          <Link href="/book">Book a visit</Link>
        </Button>
      </div>
    </main>
  );
}
