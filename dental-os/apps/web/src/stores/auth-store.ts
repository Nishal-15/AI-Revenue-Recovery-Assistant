'use client';

import { PORTAL_HOME, portalFor, type Portal } from '@aesthetiq/shared';
import { create } from 'zustand';
import type { PublicUser, SessionPayload } from '@/lib/api/types';

type Status = 'idle' | 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  /** Access token lives only in memory — never localStorage — so XSS can't exfiltrate a long-lived credential. */
  accessToken: string | null;
  user: PublicUser | null;
  status: Status;
  setSession: (s: SessionPayload) => void;
  setUser: (u: PublicUser) => void;
  setAccessToken: (t: string) => void;
  setStatus: (s: Status) => void;
  clear: () => void;
}

/**
 * Tabs share one sign-in cookie. When another tab signs in as someone else (or signs out), a tab
 * still showing the earlier account reloads, so it never keeps acting as a different person.
 */
const CHANNEL = 'aesthetiq-auth';
const channel = typeof window !== 'undefined' && 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;
const announce = (userId: string | null) => channel?.postMessage({ userId });

export const useAuth = create<AuthState>((set, get) => ({
  accessToken: null,
  user: null,
  status: 'idle',
  setSession: (s) => {
    const before = get().user?.id ?? null;
    set({ accessToken: s.accessToken, user: s.user, status: 'authenticated' });
    if (before !== s.user.id) announce(s.user.id);
  },
  setUser: (user) => set({ user }),
  setAccessToken: (accessToken) => set({ accessToken }),
  setStatus: (status) => set({ status }),
  clear: () => {
    const before = get().user?.id ?? null;
    set({ accessToken: null, user: null, status: 'anonymous' });
    if (before) announce(null);
  },
}));

channel?.addEventListener('message', (e: MessageEvent<{ userId: string | null }>) => {
  const mine = useAuth.getState().user?.id ?? null;
  if (mine && mine !== e.data.userId) window.location.reload();
});

/** Each role's own interface: Super Admin & office staff → /admin, Doctor → /doctor, Nurse → /nurse, Patient → /portal. */
export const homeFor = (u: PublicUser) => PORTAL_HOME[portalFor(u.role)];
/** Sign-in page of each portal. */
export const loginPathFor = (portal: Portal) => (portal === 'patient' ? '/patient/login' : `/${portal}/login`);
