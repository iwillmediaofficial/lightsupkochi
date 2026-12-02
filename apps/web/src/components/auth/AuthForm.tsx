import { useRef, useState, type FormEvent } from 'react';
import Turnstile, { turnstileEnabled, type TurnstileHandle } from './Turnstile';
import { supabase, fetchMe, friendlyError, atLeast } from '../../lib/supabase';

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

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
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
