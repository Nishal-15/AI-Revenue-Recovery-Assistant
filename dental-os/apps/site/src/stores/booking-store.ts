'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { SlotDTO } from '@/lib/api/types';

export type Preference = 'ANY' | 'MORNING' | 'AFTERNOON' | 'EVENING';

interface BookingState {
  step: 0 | 1 | 2 | 3 | 4;
  serviceId?: string;
  serviceSlug?: string;
  doctorId?: string; // undefined = any available doctor
  date?: string;
  preference: Preference;
  slot?: SlotDTO;
  holdToken?: string;
  holdExpiresAt?: string;
  mode: 'IN_CLINIC' | 'VIRTUAL';
  details: { firstName: string; lastName: string; email: string; phone: string; notes: string };
  set: (patch: Partial<Omit<BookingState, 'set' | 'reset'>>) => void;
  reset: () => void;
}

const initial = {
  step: 0 as const,
  preference: 'ANY' as Preference,
  mode: 'IN_CLINIC' as const,
  details: { firstName: '', lastName: '', email: '', phone: '', notes: '' },
};

/** Wizard state survives a refresh (sessionStorage only — cleared when the tab closes). */
export const useBooking = create<BookingState>()(
  persist(
    (set) => ({
      ...initial,
      set: (patch) => set(patch),
      reset: () => set({ ...initial, serviceId: undefined, serviceSlug: undefined, doctorId: undefined, date: undefined, slot: undefined, holdToken: undefined, holdExpiresAt: undefined }),
    }),
    { name: 'aq-booking', storage: createJSONStorage(() => sessionStorage) },
  ),
);
