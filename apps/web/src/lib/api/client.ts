'use client';

import { useAuth } from '@/stores/auth-store';
import type { SessionPayload } from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly issues?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

const DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';
/** '' in development (proxied by Next); https://api.yourdomain.com in production. */
export const API_BASE = `${(process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '')}/api/v1`;
const BASE = API_BASE;

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

async function transport(method: Method, path: string, body: unknown, token: string | null): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** Shown when the server is restarting or unreachable (its reply isn't the API's JSON). */
const SERVER_DOWN = 'The clinic server isn’t responding right now. Please try again in a moment.';

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: { message?: string; code?: string; issues?: { path: string; message: string }[] } | undefined;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // Not the API's own reply (e.g. a proxy's "Internal Server Error" while the API restarts).
    throw new ApiError(res.ok ? 'Unexpected reply from the server. Please try again.' : SERVER_DOWN, res.ok ? 502 : res.status, 'SERVER_UNAVAILABLE');
  }
  if (!res.ok) {
    throw new ApiError(json?.message ?? 'Something went wrong', res.status, json?.code, json?.issues);
  }
  return json as T;
}

// Single-flight refresh: concurrent 401s share one rotation request.
let refreshing: Promise<SessionPayload | null> | null = null;

export function refreshSession(): Promise<SessionPayload | null> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      if (DEMO) {
        const { demoRefresh } = await import('@/lib/demo/server');
        const s = demoRefresh();
        if (s) useAuth.getState().setSession(s);
        return s;
      }
      let res = await transport('POST', '/auth/refresh', undefined, null);
      if (res.status === 409) {
        // another tab rotated the cookie a moment ago — retry with the fresh one
        await new Promise((r) => setTimeout(r, 300));
        res = await transport('POST', '/auth/refresh', undefined, null);
      }
      if (!res.ok) return null;
      const session = (await res.json()) as SessionPayload;
      useAuth.getState().setSession(session);
      return session;
    } catch {
      return null;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  if (DEMO) {
    const { demoRequest } = await import('@/lib/demo/server');
    return demoRequest<T>(method, path, body, useAuth.getState().accessToken);
  }
  const token = useAuth.getState().accessToken;
  const send = async (t: string | null) => {
    try {
      let r = await transport(method, path, body, t);
      // Reads are safe to repeat: give a restarting server one more chance before showing an error.
      if (method === 'GET' && r.status >= 500 && !(r.headers.get('content-type') ?? '').includes('json')) {
        await new Promise((ok) => setTimeout(ok, 1500));
        r = await transport(method, path, body, t);
      }
      return r;
    } catch {
      throw new ApiError(SERVER_DOWN, 503, 'SERVER_UNAVAILABLE');
    }
  };
  let res = await send(token);
  if (res.status === 401 && token && !path.startsWith('/auth/')) {
    const session = await refreshSession();
    if (!session) {
      useAuth.getState().clear();
      throw new ApiError('Your session has ended. Please sign in again.', 401, 'SESSION_EXPIRED');
    }
    res = await send(session.accessToken);
  }
  return parse<T>(res);
}

/** Downloads an authenticated binary (e.g. invoice PDF) and saves it. */
export async function download(path: string, fileName: string) {
  if (DEMO) {
    const { demoDownload } = await import('@/lib/demo/server');
    return demoDownload(fileName);
  }
  const res = await transport('GET', path, undefined, useAuth.getState().accessToken);
  if (!res.ok) throw new ApiError('Download failed', res.status);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  a.click();
  URL.revokeObjectURL(url);
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

export function qs(params: Record<string, string | number | boolean | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Authenticated request with a raw body (multipart uploads) or raw response (blobs); retries once after a token refresh. */
async function authed(method: Method, path: string, body?: FormData): Promise<Response> {
  const send = (token: string | null) =>
    fetch(`${BASE}${path}`, { method, credentials: 'include', headers: token ? { authorization: `Bearer ${token}` } : {}, body });
  const token = useAuth.getState().accessToken;
  let res = await send(token);
  if (res.status === 401 && token) {
    const session = await refreshSession();
    if (!session) {
      useAuth.getState().clear();
      throw new ApiError('Your session has ended. Please sign in again.', 401, 'SESSION_EXPIRED');
    }
    res = await send(session.accessToken);
  }
  return res;
}

/** multipart/form-data upload (e.g. patient files). */
export async function uploadForm<T>(path: string, form: FormData): Promise<T> {
  return parse<T>(await authed('POST', path, form));
}

/** Fetch an authenticated file as a Blob (for in-app viewing). */
export async function fetchBlob(path: string): Promise<Blob> {
  const res = await authed('GET', path);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let message = 'Could not open the file';
    try {
      message = JSON.parse(text).message ?? message;
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, res.status);
  }
  return res.blob();
}
