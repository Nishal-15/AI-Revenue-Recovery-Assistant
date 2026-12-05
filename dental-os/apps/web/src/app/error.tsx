'use client';

import { Button } from '@/components/ui/button';

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="flex min-h-[70vh] flex-col items-center justify-center px-6 text-center">
      <h1 className="text-5xl text-ink-900">Something went wrong.</h1>
      <p className="mt-4 max-w-md text-ink-500">Please try again. If the problem continues, call the clinic and we’ll help straight away.</p>
      <Button className="mt-8" variant="ink" onClick={reset}>
        Try again
      </Button>
    </main>
  );
}
