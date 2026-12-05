'use client';

import '@dental-os/revenue-recovery/style.css';
import { RevenueRecovery } from '@dental-os/revenue-recovery';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/stores/auth-store';

/** What GET /recovery/session returns (apps/api/src/modules/recovery). */
interface RecoverySession {
  supabaseUrl: string;
  anonKey: string;
  clinicId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

interface Connection {
  key: string;
  client: SupabaseClient;
  clinicId: string;
}

/**
 * One Supabase client per Dental OS sign-in, kept for the life of the tab so moving between pages
 * doesn't sign in again. It lives in memory only (never localStorage), like the Dental OS access token,
 * and refreshes its own session while the page is open.
 */
let current: Connection | null = null;

async function connect(key: string): Promise<Connection> {
  if (current?.key === key) return current;
  if (current) void current.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  const s = await api.get<RecoverySession>('/recovery/session');
  const client = createClient(s.supabaseUrl, s.anonKey, {
    auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const { error } = await client.auth.setSession({ access_token: s.accessToken, refresh_token: s.refreshToken });
  if (error) throw new ApiError('Couldn’t open Revenue Recovery. Please reload the page.', 502, 'RECOVERY_SIGN_IN_FAILED');
  current = { key, client, clinicId: s.clinicId };
  return current;
}

/** Set-up steps still to do (the API's message says which); retrying won't help. */
const NOT_READY = new Set(['RECOVERY_NOT_CONFIGURED', 'RECOVERY_NOT_INSTALLED']);

/**
 * Revenue Recovery inside the Dental OS: missed enquiries, patients who haven't come back for
 * planned care, overdue follow-ups, WhatsApp follow-ups and recovered revenue. The Dental OS stays
 * in charge of patients, appointments, staff and appointment reminders (hostManaged).
 */
export default function RecoveryWorkspace() {
  const user = useAuth((s) => s.user);
  const sessionKey = useAuth((s) => (s.user ? `${s.user.id}` : ''));
  const [conn, setConn] = useState<Connection | null>(current?.key === sessionKey ? current : null);
  const [error, setError] = useState<ApiError | Error>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!sessionKey) return;
    let live = true;
    setError(undefined);
    connect(sessionKey)
      .then((c) => live && setConn(c))
      .catch((err: unknown) => live && setError(err instanceof Error ? err : new Error('Couldn’t open Revenue Recovery')));
    return () => {
      live = false;
    };
  }, [sessionKey, attempt]);

  if (error) {
    const notReady = error instanceof ApiError && !!error.code && NOT_READY.has(error.code);
    return (
      <EmptyState
        title={notReady ? 'Revenue Recovery isn’t ready yet' : 'Couldn’t open Revenue Recovery'}
        description={error.message}
        action={
          !notReady && (
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          )
        }
      />
    );
  }
  if (!conn || !user) return <Skeleton className="h-[70vh] rounded-3xl" />;

  return (
    <div className="overflow-hidden rounded-3xl border border-ink-900/[0.06] shadow-soft">
      <RevenueRecovery supabase={conn.client} clinicId={conn.clinicId} currency="INR" theme="aesthetiq" hostManaged />
    </div>
  );
}
