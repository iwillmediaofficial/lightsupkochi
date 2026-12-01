import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { CONFIG } from '../../lib/config';

/**
 * Cloudflare Turnstile (free, privacy-friendly bot check). Renders nothing when no site key
 * is configured, so login keeps working until protection is switched on.
 * Supabase Auth verifies the token server-side (Auth → Attack Protection → CAPTCHA).
 */
declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id?: string) => void;
    };
  }
}

export type TurnstileHandle = { reset: () => void };
export const turnstileEnabled = () => !!CONFIG.turnstileSiteKey;

let scriptPromise: Promise<void> | null = null;
function loadScript() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load the security check. Check your connection.'));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

const Turnstile = forwardRef<TurnstileHandle, { onToken: (t: string | null) => void }>(function Turnstile({ onToken }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);

  useImperativeHandle(ref, () => ({
    reset: () => { onToken(null); if (id.current) window.turnstile?.reset(id.current); },
  }));

  useEffect(() => {
    if (!turnstileEnabled()) return;
    let alive = true;
    loadScript().then(() => {
      if (!alive || !box.current || !window.turnstile) return;
      id.current = window.turnstile.render(box.current, {
        sitekey: CONFIG.turnstileSiteKey,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        size: 'flexible',
        callback: (t: string) => onToken(t),
        'expired-callback': () => onToken(null),
        'error-callback': () => onToken(null),
      });
    }).catch(() => onToken(null));
    return () => { alive = false; if (id.current) window.turnstile?.remove(id.current); };
  }, []);

  if (!turnstileEnabled()) return null;
  return <div ref={box} className="min-h-[65px]" />;
});

export default Turnstile;
