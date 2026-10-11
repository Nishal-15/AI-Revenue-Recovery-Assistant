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

export const useAuth = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  status: 'idle',
  setSession: (s) => set({ accessToken: s.accessToken, user: s.user, status: 'authenticated' }),
  setUser: (user) => set({ user }),
  setAccessToken: (accessToken) => set({ accessToken }),
  setStatus: (status) => set({ status }),
  clear: () => set({ accessToken: null, user: null, status: 'anonymous' }),
}));

/** Each role's own interface: Super Admin & office staff → /admin, Doctor → /doctor, Nurse → /nurse, Patient → /portal. */
export const homeFor = (u: PublicUser) => PORTAL_HOME[portalFor(u.role)];
/** Sign-in page of each portal. */
export const loginPathFor = (portal: Portal) => (portal === 'patient' ? '/patient/login' : `/${portal}/login`);
