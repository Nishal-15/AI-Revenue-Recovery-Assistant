'use client';

import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { PatientSummary } from '@/lib/api/types';

interface IdentifyHit {
  id: string;
  patientCode: string;
  firstName: string;
  lastName: string;
  birthYear: number | null;
  phoneLast4: string | null;
}

/**
 * Search-as-you-type patient selector (name, mobile or Patient ID).
 * `identify` mode (nurses) uses /patients/identify, which returns only what is needed to pick
 * the right person: name, Patient ID, birth year and the last 4 phone digits.
 */
export function PatientPicker({ id, value, onChange, identify }: { id: string; value?: PatientSummary; onChange: (p?: PatientSummary) => void; identify?: boolean }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const search = useApiQuery<PatientSummary[]>(['patients', 'search', term], !identify && term.length >= 2 && !value ? `/patients/search?q=${encodeURIComponent(term)}` : null);
  const ident = useApiQuery<IdentifyHit[]>(['patients', 'identify', term], identify && term.length >= 2 && !value ? `/patients/identify?q=${encodeURIComponent(term)}` : null);
  const res = identify
    ? {
        ...ident,
        data: ident.data?.map((h) => ({ id: h.id, patientCode: h.patientCode, firstName: h.firstName, lastName: h.lastName, phone: h.phoneLast4 ? `•••• ${h.phoneLast4}` : '—', birthYear: h.birthYear })),
      }
    : search;

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-ink-900/10 bg-porcelain-50 px-3 py-2 text-sm">
        <span>
          <span className="font-medium text-ink-900">
            {value.firstName} {value.lastName}
          </span>{' '}
          <span className="font-mono text-xs text-ink-400">{value.patientCode}</span> <span className="text-xs text-ink-400">· {value.phone}</span>
        </span>
        <button type="button" onClick={() => onChange(undefined)} className="text-ink-400 hover:text-ink-900" aria-label="Change patient">
          <X className="size-4" />
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
      <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, mobile or AF-YYYY-NNNNNN" className="pl-9" autoComplete="off" />
      {term.length >= 2 && (
        <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-ink-900/10 bg-white py-1 text-sm shadow-lift" role="listbox">
          {res.isLoading && <li className="px-3 py-2 text-ink-400">Searching…</li>}
          {res.data?.length === 0 && <li className="px-3 py-2 text-ink-400">No patients match “{term}”.</li>}
          {res.error && <li className="px-3 py-2 text-danger">{res.error.message}</li>}
          {res.data?.map((p) => (
            <li key={p.id} role="option" aria-selected={false}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-porcelain-50" onClick={() => onChange(p)}>
                <span className="font-medium text-ink-900">
                  {p.firstName} {p.lastName}
                </span>{' '}
                <span className="font-mono text-xs text-ink-400">{p.patientCode}</span> <span className="text-xs text-ink-400">· {p.phone}</span>
                {'birthYear' in p && p.birthYear ? <span className="text-xs text-ink-400"> · born {String(p.birthYear)}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
