'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import { api, API_BASE } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { areaBaseOf, inArea } from '@/lib/area';
import { isDemo } from '@/lib/site-config';
import { cn, fmtDateTime } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

export interface InboxItemDTO {
  id: string;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  readAt?: string | null;
  createdAt: string;
}

/** Query keys refreshed when something happens, so open dashboards update without a reload. */
const REFRESH_KEYS = ['appointments', 'visit-requests', 'patient-files', 'me', 'analytics', 'my-uploads', 'inbox'];

/**
 * Live stream of the signed-in user's own notifications (authenticated fetch-SSE).
 * Reconnects with back-off and a fresh token; the database is the source of truth, so missed
 * events simply appear on the next fetch.
 */
export function useInboxStream() {
  const qc = useQueryClient();
  const token = useAuth((s) => s.accessToken);
  useEffect(() => {
    if (!token || isDemo) return;
    let stop = false;
    let ctrl: AbortController | undefined;
    let delay = 2_000;
    const loop = async () => {
      while (!stop) {
        ctrl = new AbortController();
        try {
          const res = await fetch(`${API_BASE}/inbox/stream`, {
            headers: { authorization: `Bearer ${useAuth.getState().accessToken}`, accept: 'text/event-stream' },
            signal: ctrl.signal,
          });
          if (!res.ok || !res.body) throw new Error(String(res.status));
          delay = 2_000;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split('\n\n');
            buffer = chunks.pop() ?? '';
            if (chunks.some((c) => /^event: inbox/m.test(c))) {
              await Promise.all(REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
            }
          }
        } catch {
          if (stop) return;
        }
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 60_000);
      }
    };
    void loop();
    return () => {
      stop = true;
      ctrl?.abort();
    };
  }, [token, qc]);
}

/** Bell + dropdown, used in every portal's header. */
export function NotificationBell({ tone = 'light', allHref }: { tone?: 'light' | 'plain'; allHref: string }) {
  useInboxStream();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = useApiQuery<{ unread: number }>(['inbox', 'unread'], isDemo ? null : '/inbox/unread-count', { refetchInterval: 120_000 });
  const list = useApiQuery<InboxItemDTO[]>(['inbox', 'list', 'recent'], open && !isDemo ? '/inbox?take=15' : null);
  const n = unread.data?.unread ?? 0;

  useEffect(() => {
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const markAll = async () => {
    await api.post('/inbox/read-all');
    await qc.invalidateQueries({ queryKey: ['inbox'] });
  };
  const openItem = async (i: InboxItemDTO) => {
    if (!i.readAt) await api.post(`/inbox/${i.id}/read`).catch(() => undefined);
    await qc.invalidateQueries({ queryKey: ['inbox'] });
    setOpen(false);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn('relative grid size-10 place-items-center rounded-full', tone === 'light' ? 'bg-white shadow-soft' : 'hover:bg-porcelain-100')}
        aria-label={`Notifications${n ? ` (${n} unread)` : ''}`}
        aria-expanded={open}
      >
        <Bell className="size-4" />
        {n > 0 && <span className="absolute -top-0.5 -right-0.5 grid min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white ring-2 ring-white">{n > 99 ? '99+' : n}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-2xl bg-white p-2 shadow-lift" role="dialog" aria-label="Notifications">
          <div className="flex items-center justify-between px-2 py-1.5">
            <p className="text-sm font-semibold text-ink-900">Notifications</p>
            {n > 0 && (
              <button type="button" onClick={() => void markAll()} className="flex items-center gap-1 text-xs text-champagne-700 hover:underline">
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {isDemo && <p className="p-4 text-sm text-ink-400">Notifications appear here in the live system.</p>}
            {list.isLoading && <Skeleton className="m-2 h-24" />}
            {list.data?.length === 0 && <p className="p-4 text-sm text-ink-400">You’re all caught up.</p>}
            {list.data?.map((i) => {
              const inner = (
                <>
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', i.readAt ? 'bg-transparent' : 'bg-champagne-500')} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-sm', i.readAt ? 'text-ink-600' : 'font-medium text-ink-900')}>{i.title}</span>
                    {i.body && <span className="line-clamp-2 block text-xs whitespace-pre-line text-ink-500">{i.body}</span>}
                    <span className="block text-[11px] text-ink-400">{fmtDateTime(i.createdAt)}</span>
                  </span>
                </>
              );
              return i.link ? (
                <Link key={i.id} href={inArea(i.link, areaBaseOf(window.location.pathname))} onClick={() => void openItem(i)} className="flex gap-2 rounded-xl p-2.5 hover:bg-porcelain-100">
                  {inner}
                </Link>
              ) : (
                <button key={i.id} type="button" onClick={() => void openItem(i)} className="flex w-full gap-2 rounded-xl p-2.5 text-left hover:bg-porcelain-100">
                  {inner}
                </button>
              );
            })}
          </div>
          <Link href={allHref} onClick={() => setOpen(false)} className="block rounded-xl p-2 text-center text-xs font-medium text-champagne-700 hover:bg-porcelain-100">
            See all notifications
          </Link>
        </div>
      )}
    </div>
  );
}

/** Full history page (paged), shared by all portals. */
export function NotificationsPage({ title = 'Notifications' }: { title?: string }) {
  const qc = useQueryClient();
  const [pages, setPages] = useState<InboxItemDTO[][]>([]);
  const first = useApiQuery<InboxItemDTO[]>(['inbox', 'list', 'page'], isDemo ? null : '/inbox?take=30');
  const [loadingMore, setLoadingMore] = useState(false);
  const items = [...(first.data ?? []), ...pages.flat()];
  const more = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const next = await api.get<InboxItemDTO[]>(`/inbox?take=30&before=${encodeURIComponent(last.createdAt)}`);
      setPages((p) => [...p, next]);
    } finally {
      setLoadingMore(false);
    }
  };
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl text-ink-900">{title}</h1>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            await api.post('/inbox/read-all');
            setPages([]);
            await qc.invalidateQueries({ queryKey: ['inbox'] });
          }}
        >
          <CheckCheck /> Mark all read
        </Button>
      </div>
      {first.isLoading && <Skeleton className="h-48 rounded-2xl" />}
      {!first.isLoading && items.length === 0 && <EmptyState icon={<Bell className="size-6" />} title="No notifications yet" description="Appointment updates, reminders and documents will appear here." />}
      <ul className="divide-y divide-ink-900/[0.05] rounded-2xl bg-white shadow-soft">
        {items.map((i) => (
          <li key={i.id} className="flex gap-3 p-4">
            <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', i.readAt ? 'bg-porcelain-200' : 'bg-champagne-500')} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className={cn('text-sm', i.readAt ? 'text-ink-700' : 'font-medium text-ink-900')}>{i.title}</p>
              {i.body && <p className="text-sm whitespace-pre-line text-ink-500">{i.body}</p>}
              <p className="text-xs text-ink-400">{fmtDateTime(i.createdAt)}</p>
            </div>
            {i.link && (
              <Button asChild size="sm" variant="ghost">
                <Link href={inArea(i.link, areaBaseOf(window.location.pathname))}>Open</Link>
              </Button>
            )}
          </li>
        ))}
      </ul>
      {items.length >= 30 && (
        <div className="mt-4 text-center">
          <Button variant="outline" size="sm" loading={loadingMore} onClick={() => void more()}>
            Load older
          </Button>
        </div>
      )}
    </>
  );
}
