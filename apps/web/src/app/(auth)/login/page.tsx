import { redirect } from 'next/navigation';

/** Legacy URL: the sign-in page lives at the portal root. */
export default async function LoginRedirect({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  redirect(next ? `/?next=${encodeURIComponent(next)}` : '/');
}
