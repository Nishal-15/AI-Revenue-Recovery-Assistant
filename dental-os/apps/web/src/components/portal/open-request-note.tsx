'use client';

import { DAY_PERIOD_LABELS } from '@aesthetiq/shared';
import { useApiQuery } from '@/lib/api/hooks';
import type { VisitRequestDTO } from '@/lib/api/types';
import { fmt } from '@/lib/utils';

/** The patient's requests that are waiting for the clinic to set a time (newest first). */
export function useOpenRequests() {
  const q = useApiQuery<VisitRequestDTO[]>(['me', 'visit-requests'], '/me/visit-requests', { refetchInterval: 60_000 });
  return (q.data ?? []).filter((r) => r.status === 'PENDING' || r.status === 'ALTERNATIVES_OFFERED');
}

export const requestDay = (r: VisitRequestDTO) =>
  `${fmt(`${r.date}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' })}, ${DAY_PERIOD_LABELS[r.period].label.toLowerCase()}`;

export const requestStatus = (r: VisitRequestDTO) =>
  r.status === 'ALTERNATIVES_OFFERED' ? 'The clinic offered times: choose one in My appointments' : 'Requested: the clinic will confirm the exact time';
