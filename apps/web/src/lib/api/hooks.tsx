'use client';

import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { homeFor, useAuth } from '@/stores/auth-store';
import { api, ApiError, refreshSession } from './client';

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export function useApiQuery<T>(key: unknown[], path: string | null, opts?: Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>) {
  return useQuery<T, ApiError>({
    queryKey: key,
    queryFn: () => api.get<T>(path!),
    enabled: path !== null && (opts?.enabled ?? true),
    ...opts,
  });
}

export function useApiMutation<TBody, TResult = unknown>(
  method: 'post' | 'patch' | 'put' | 'del',
  path: string | ((body: TBody) => string),
  invalidate: unknown[][] = [],
) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TBody>({
    mutationFn: (body: TBody) => {
      const p = typeof path === 'function' ? path(body) : path;
      if (method === 'del') return api.del<TResult>(p);
      return api[method]<TResult>(p, body);
    },
    onSuccess: () => Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k }))),
  });
}

/**
 * Client-side session guard for the portal/admin areas. Restores the session
 * from the HttpOnly refresh cookie on first load, then enforces the area's role.
 * (All data is fetched with the access token, so the server enforces access
 * regardless — this guard only improves UX.)
 */
export function useRequireSession(area: 'portal' | 'admin') {
  const router = useRouter();
  const { status, user, setStatus } = useAuth();

  useEffect(() => {
    if (status !== 'idle') return;
    setStatus('loading');
    refreshSession().then((s) => {
      if (!s) useAuth.getState().clear();
    });
  }, [status, setStatus]);

  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=/${area}`);
    if (status === 'authenticated' && user) {
      const isPatient = user.role === 'PATIENT';
      if (area === 'portal' && !isPatient) router.replace(homeFor(user));
      if (area === 'admin' && isPatient) router.replace('/portal');
      if (area === 'admin' && user.mfaEnrollmentRequired && !location.pathname.startsWith('/admin/security')) router.replace('/admin/security');
    }
  }, [status, user, area, router]);

  return { ready: status === 'authenticated' && !!user, user };
}
