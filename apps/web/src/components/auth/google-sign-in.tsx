'use client';

import { useEffect, useRef, useState } from 'react';

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const SCRIPT = 'https://accounts.google.com/gsi/client';

interface GoogleId {
  initialize(options: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: 'popup'; use_fedcm_for_prompt?: boolean; itp_support?: boolean }): void;
  renderButton(el: HTMLElement, options: Record<string, string | number>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

let loading: Promise<void> | null = null;
function loadScript() {
  loading ??= new Promise<void>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    const s = Object.assign(document.createElement('script'), { src: SCRIPT, async: true, defer: true });
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error('Google sign-in could not load'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Google's official "Continue with Google" button (Google Identity Services). Hands the signed ID
 * token to `onCredential`; the API verifies it. Hidden when NEXT_PUBLIC_GOOGLE_CLIENT_ID isn't set.
 */
export function GoogleSignIn({ onCredential, disabled, text = 'continue_with', divider = true }: { onCredential: (credential: string) => void; disabled?: boolean; text?: 'continue_with' | 'signup_with' | 'signin_with'; divider?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  callback.current = onCredential;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!CLIENT_ID || !box.current) return;
    let active = true;
    loadScript()
      .then(() => {
        if (!active || !box.current || !window.google) return;
        window.google.accounts.id.initialize({ client_id: CLIENT_ID, callback: (r) => r.credential && callback.current(r.credential), ux_mode: 'popup', itp_support: true });
        window.google.accounts.id.renderButton(box.current, { theme: 'outline', size: 'large', shape: 'pill', text, logo_alignment: 'center', width: Math.min(box.current.offsetWidth || 400, 400) });
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [text]);

  if (!CLIENT_ID) return null;
  return (
    <div>
      {divider && (
        <div className="my-6 flex items-center gap-3 text-xs text-ink-400">
          <span className="h-px flex-1 bg-ink-900/10" />
          or
          <span className="h-px flex-1 bg-ink-900/10" />
        </div>
      )}
      <div ref={box} className={disabled ? 'pointer-events-none flex justify-center opacity-60' : 'flex justify-center'} aria-busy={disabled} />
      {failed && <p className="mt-2 text-center text-xs text-ink-400">Google sign-in couldn’t load. Use your email and password.</p>}
    </div>
  );
}
