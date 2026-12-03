import { useEffect, useRef, useState, type FormEvent } from 'react';
import Turnstile, { turnstileEnabled, type TurnstileHandle } from './Turnstile';
import { supabase, fetchMe, friendlyError, atLeast, NO_AUTO_KEY } from '../../lib/supabase';
import { CONFIG } from '../../lib/config';

/* Google's own sign-in button (Google Identity Services). Google then names lightsupkochi.com on its
   screen, not the Supabase address that the redirect flow shows. The redirect button stays as a fallback. */
declare global {
  interface Window { google?: any }
}
let gsiLoad: Promise<void> | null = null;
function loadGsi(): Promise<void> {
  gsiLoad ??= new Promise<void>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    // login.astro and signup.astro start this download early (#gsi-client); reuse it if it is there
    let s = document.getElementById('gsi-client') as HTMLScriptElement | null;
    if (!s) {
      s = document.createElement('script');
      s.id = 'gsi-client';
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      document.head.appendChild(s);
    }
    s.addEventListener('load', () => resolve());
    s.addEventListener('error', () => {
      gsiLoad = null;
      reject(new Error('Google sign-in could not load'));
    });
  });
  return gsiLoad;
}
async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Mode = 'login' | 'signup' | 'forgot';

/** Only allow same-site relative redirects (prevents open-redirect abuse). */
function safeNext(): string | null {
  const n = new URLSearchParams(location.search).get('next');
  return n && n.startsWith('/') && !n.startsWith('//') ? n : null;
}

export default function AuthForm({ initialMode = 'login' }: { initialMode?: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [showPw, setShowPw] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const ts = useRef<TurnstileHandle>(null);

  async function afterLogin() {
    const me = await fetchMe();
    try {
      localStorage.setItem('luk-role', me?.role ?? 'customer');
    } catch {}
    const next = safeNext();
    location.replace(next ?? (atLeast(me?.role, 'staff') ? '/admin' : '/account'));
  }

  // Back from Google: supabase-js reads the sign-in from the URL; then carry on as a normal log-in.
  const fromOAuth = typeof location !== 'undefined' && /[#&?](access_token|code|error_description)=/.test(location.search + location.hash);
  const [oauthBusy, setOauthBusy] = useState(false);
  useEffect(() => {
    if (!fromOAuth) return;
    setOauthBusy(true);
    const params = new URLSearchParams(location.search.slice(1) + '&' + location.hash.slice(1));
    const failed = params.get('error_description');
    (async () => {
      try {
        if (failed) throw new Error(failed);
        const { data, error } = await supabase().auth.getSession();
        if (error) throw error;
        if (!data.session) throw new Error('Google sign-in did not finish. Please try again.');
        await afterLogin();
      } catch (err) {
        setError(friendlyError(err));
        setOauthBusy(false);
        const next = safeNext();
        history.replaceState(null, '', location.pathname + (next ? `?next=${encodeURIComponent(next)}` : ''));
      }
    })();
  }, []);

  // Google's button: it hands back a signed ID token, which Supabase checks (with the nonce) and signs in.
  const gBtn = useRef<HTMLDivElement>(null);
  // 'loading': a placeholder the size of Google's button; 'ready': Google's button; 'failed': our redirect button
  const [gsi, setGsi] = useState<'loading' | 'ready' | 'failed'>('loading');
  const gsiState = useRef(gsi);
  gsiState.current = gsi;
  useEffect(() => {
    if (mode === 'forgot') return;
    if (fromOAuth || !CONFIG.googleClientId) {
      setGsi('failed');
      return;
    }
    let alive = true;
    // if Google's button is not there in 3 s, show ours (and keep it, so nothing swaps later)
    const giveUp = setTimeout(() => {
      if (alive && gsiState.current === 'loading') setGsi('failed');
    }, 3000);
    (async () => {
      try {
        await loadGsi();
        const nonce = crypto.randomUUID() + crypto.randomUUID();
        const hashed = await sha256Hex(nonce);
        const el = gBtn.current;
        const g = window.google?.accounts?.id;
        if (!alive || !el || !g || gsiState.current === 'failed') return;
        // after a log-out, One Tap still shows but waits for a tap (see markGoogleSignedOut)
        let signedOut = false;
        try { signedOut = localStorage.getItem(NO_AUTO_KEY) === '1'; } catch {}
        g.initialize({
          client_id: CONFIG.googleClientId,
          nonce: hashed,
          context: mode === 'signup' ? 'signup' : 'signin',
          ux_mode: 'popup',
          // One Tap: a returning Google user is signed in without a click; others get a one-tap panel
          auto_select: !signedOut,
          use_fedcm_for_prompt: true,
          cancel_on_tap_outside: true,
          callback: async ({ credential }: { credential: string }) => {
            setError(null);
            setOauthBusy(true);
            try {
              const { error } = await supabase().auth.signInWithIdToken({ provider: 'google', token: credential, nonce });
              if (error) throw error;
              try { localStorage.removeItem(NO_AUTO_KEY); } catch {}
              await afterLogin();
            } catch (err) {
              setError(friendlyError(err));
              setOauthBusy(false);
            }
          },
        });
        el.replaceChildren();
        g.renderButton(el, {
          type: 'standard',
          // dark page: Google's black button; light page: the white outline one
          theme: document.documentElement.classList.contains('dark') ? 'filled_black' : 'outline',
          size: 'large',
          shape: 'pill',
          text: mode === 'signup' ? 'signup_with' : 'continue_with',
          logo_alignment: 'center',
          width: Math.min(400, el.parentElement?.clientWidth || 320),
        });
        // One Tap on the log-in and sign-up pages (Google words it 'Sign up with Google' on sign-up)
        g.prompt();
        // Google draws its button in a frame: drop the placeholder once that frame has loaded
        const frame = el.querySelector('iframe');
        await new Promise<void>((done) => {
          if (!frame) return done();
          frame.addEventListener('load', () => done(), { once: true });
          setTimeout(done, 1500);
        });
        if (alive && gsiState.current === 'loading') setGsi('ready');
      } catch {
        if (alive) setGsi('failed');
      }
    })();
    return () => {
      alive = false;
      clearTimeout(giveUp);
      window.google?.accounts?.id?.cancel?.();
    };
  }, [mode]);

  async function google() {
    setError(null);
    setOauthBusy(true);
    const next = safeNext();
    const { error } = await supabase().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${location.origin}/login${next ? `?next=${encodeURIComponent(next)}` : ''}`,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) {
      setError(friendlyError(error));
      setOauthBusy(false);
    }
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get('email') ?? '').trim().toLowerCase();
    const password = String(f.get('password') ?? '');
    setError(null);
    setInfo(null);
    if (turnstileEnabled() && !captcha) {
      setError('Please wait for the security check to finish.');
      return;
    }
    const captchaToken = captcha ?? undefined;
    setBusy(true);
    try {
      const sb = supabase();
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password, options: { captchaToken } });
        if (error) throw error;
        await afterLogin();
      } else if (mode === 'signup') {
        const full_name = String(f.get('full_name') ?? '').trim();
        const phone = String(f.get('phone') ?? '').replace(/\D/g, '').slice(-10);
        if (full_name.length < 2) throw new Error('Please enter your full name.');
        if (phone.length !== 10) throw new Error('Enter a valid 10-digit mobile number.');
        if (password.length < 8) throw new Error('Password must be at least 8 characters.');
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: { data: { full_name, phone }, emailRedirectTo: `${location.origin}/account`, captchaToken },
        });
        if (error) throw error;
        if (data.session) await afterLogin();
        else setInfo('Account created. Check your email to confirm it, then log in.');
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email, {
          redirectTo: `${location.origin}/reset-password`,
          captchaToken,
        });
        if (error) throw error;
        setInfo('If an account exists for this email, a reset link is on its way.');
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
      ts.current?.reset(); // tokens are single-use
    }
  }

  const title = mode === 'login' ? 'Welcome back' : mode === 'signup' ? 'Create your account' : 'Reset password';
  const sub =
    mode === 'login'
      ? 'Log in to book gear and manage your rentals.'
      : mode === 'signup'
        ? 'One account for all your bookings. Takes 30 seconds.'
        : 'We will email you a link to set a new password.';

  return (
    <div className="w-full max-w-[420px]">
      <h1 className="text-3xl font-bold">{title}</h1>
      <p className="mt-2 text-dim">{sub}</p>

      {mode !== 'forgot' && (
        <>
          <div className={gsi === 'failed' || oauthBusy ? 'hidden' : 'relative mt-8 min-h-10'}>
            <div ref={gBtn} className={`flex justify-center min-h-10 [color-scheme:light] transition-opacity duration-200 ${gsi === 'ready' ? '' : 'opacity-0'}`} />
            {gsi === 'loading' && (
              // same size, colour and corners as Google's outline button, so it appears in place
              <div aria-hidden="true" className="absolute top-0 h-10 left-1/2 -translate-x-1/2 w-full max-w-[400px] rounded-full border border-[#dadce0] bg-white dark:border-[#131314] dark:bg-[#131314]" />
            )}
          </div>
          {gsi !== 'failed' && oauthBusy && <p role="status" className="mt-8 h-10 flex items-center justify-center text-sm font-semibold text-dim">Signing in…</p>}
          <button
            type="button"
            onClick={google}
            disabled={oauthBusy || busy}
            className={`${gsi === 'failed' ? 'flex' : 'hidden'} mt-8 w-full h-12 rounded-full border border-line bg-white text-[#1f1f1f] dark:bg-[#131314] dark:text-[#e3e3e3] dark:border-[#8e918f] font-semibold text-[15px] items-center justify-center gap-3 hover:bg-[#f2f3f3] dark:hover:bg-[#2a2a2c] disabled:opacity-60`}
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            {oauthBusy ? 'Signing in…' : 'Continue with Google'}
          </button>
          <div className="mt-6 flex items-center gap-3 text-xs text-dim" aria-hidden="true">
            <span className="h-px flex-1 bg-line" />
            or use your email
            <span className="h-px flex-1 bg-line" />
          </div>
        </>
      )}

      <form onSubmit={onSubmit} className={mode === 'forgot' ? 'mt-8 space-y-4' : 'mt-6 space-y-4'} noValidate>
        {mode === 'signup' && (
          <>
            <div>
              <label className="label" htmlFor="full_name">Full name</label>
              <input className="input" id="full_name" name="full_name" autoComplete="name" required />
            </div>
            <div>
              <label className="label" htmlFor="phone">Mobile (WhatsApp)</label>
              <input className="input" id="phone" name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98xxxxxxxx" required />
            </div>
          </>
        )}
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" autoComplete="email" required />
        </div>
        {mode !== 'forgot' && (
          <div>
            <div className="flex justify-between items-baseline">
              <label className="label" htmlFor="password">Password</label>
              {mode === 'login' && (
                <button type="button" className="text-xs font-bold text-dim hover:text-ink" onClick={() => setMode('forgot')}>
                  Forgot?
                </button>
              )}
            </div>
            <div className="relative">
              <input
                className="input pr-16"
                id="password"
                name="password"
                type={showPw ? 'text' : 'password'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                minLength={8}
                required
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-xs font-bold text-dim px-2 py-1"
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? 'Hide' : 'Show'}
              </button>
            </div>
            {mode === 'signup' && <p className="mt-1.5 text-xs text-dim">At least 8 characters.</p>}
          </div>
        )}

        <Turnstile ref={ts} onToken={setCaptcha} />
        {error && <p role="alert" className="rounded-xl bg-bad/10 text-bad text-sm px-3.5 py-2.5">{error}</p>}
        {info && <p role="status" className="rounded-xl bg-brand-soft text-brand-ink text-sm px-3.5 py-2.5 dark:bg-brand/15 dark:text-brand">{info}</p>}

        <button className="btn-primary w-full h-12 text-[15px]" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
        </button>
        {mode === 'signup' && (
          <p className="text-xs text-dim text-center">
            By creating an account you agree to our <a href="/terms" target="_blank" className="link">rental terms</a> and <a href="/privacy" target="_blank" className="link">privacy policy</a>.
          </p>
        )}
      </form>

      <p className="mt-6 text-sm text-dim text-center">
        {mode === 'login' ? (
          <>New here? <button className="link text-ink" onClick={() => { setMode('signup'); setError(null); }}>Create an account</button></>
        ) : (
          <>Already have an account? <button className="link text-ink" onClick={() => { setMode('login'); setError(null); setInfo(null); }}>Log in</button></>
        )}
      </p>
    </div>
  );
}
