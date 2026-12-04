import { useEffect, useState, type FormEvent } from 'react';
import { supabase, friendlyError } from '../../lib/supabase';

export default function ResetPassword() {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const sb = supabase();
    // The recovery link signs the user in via the URL; wait for that session.
    const { data } = sb.auth.onAuthStateChange((_e, session) => session && setReady(true));
    sb.auth.getSession().then(({ data: d }) => d.session && setReady(true));
    return () => data.subscription.unsubscribe();
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const pw = String(new FormData(e.currentTarget).get('password') ?? '');
    if (pw.length < 8) return setMsg({ ok: false, text: 'Password must be at least 8 characters.' });
    setBusy(true);
    const { error } = await supabase().auth.updateUser({ password: pw });
    setBusy(false);
    if (error) setMsg({ ok: false, text: friendlyError(error) });
    else {
      setMsg({ ok: true, text: 'Password updated. Taking you to your account…' });
      setTimeout(() => location.replace('/account'), 1200);
    }
  }

  return (
    <div className="w-full max-w-[420px]">
      <h1 className="text-3xl font-bold">Set a new password</h1>
      {!ready ? (
        <p className="mt-4 text-dim">Open this page from the reset link in your email.</p>
      ) : (
        <form onSubmit={onSubmit} className="mt-8 space-y-4">
          <div>
            <label className="label" htmlFor="password">New password</label>
            <input className="input" id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          </div>
          {msg && <p role="alert" className={msg.ok ? 'text-brand-ink dark:text-brand text-sm' : 'text-bad text-sm'}>{msg.text}</p>}
          <button className="btn-primary w-full h-12" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        </form>
      )}
    </div>
  );
}
