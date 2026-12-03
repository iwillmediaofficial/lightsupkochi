import { useEffect, useState, type FormEvent } from 'react';
import { supabase, fetchMe, friendlyError, atLeast, markGoogleSignedOut, type Me } from '../../lib/supabase';
import MyBookings from './MyBookings';
import IdUpload from './IdUpload';
import { AccountSkeleton } from '../Skeleton';

interface Profile {
  full_name: string | null;
  phone: string | null;
  whatsapp: string | null;
  address_line: string | null;
  city: string | null;
  pincode: string | null;
  email: string | null;
  id_status: Me['id_status'];
}

const ID_COPY: Record<Me['id_status'], { badge: string; cls: string; text: string }> = {
  none: { badge: 'Not uploaded', cls: 'badge-dim', text: 'You will upload one ID (Aadhaar, Voter ID or Driving Licence) with your first booking. It is a one-time step.' },
  pending: { badge: 'Under review', cls: 'badge-warn', text: 'We are checking your ID. You can still book; we confirm bookings once your ID is verified.' },
  verified: { badge: 'Verified', cls: 'badge-ok', text: 'Your ID is verified. You can book in one step.' },
  rejected: { badge: 'Needs re-upload', cls: 'badge-bad', text: 'We could not verify your ID. Please upload a clear photo with your next booking.' },
};

export default function AccountApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [p, setP] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showId, setShowId] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const m = await fetchMe();
        if (!m) {
          location.replace(`/login?next=${encodeURIComponent('/account')}`);
          return;
        }
        localStorage.setItem('luk-role', m.role);
        setMe(m);
        const { data, error } = await supabase()
          .from('profiles')
          .select('full_name, phone, whatsapp, address_line, city, pincode, email, id_status')
          .eq('id', m.id)
          .single();
        if (error) throw error;
        setP(data as Profile);
      } catch (e) {
        setMsg({ ok: false, text: friendlyError(e) });
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!me) return;
    const f = new FormData(e.currentTarget);
    const clean = (k: string) => {
      const v = String(f.get(k) ?? '').trim();
      return v === '' ? null : v;
    };
    const digits = (k: string) => {
      const v = String(f.get(k) ?? '').replace(/\D/g, '').slice(-10);
      return v === '' ? null : v;
    };
    const patch = {
      full_name: clean('full_name'),
      phone: digits('phone'),
      whatsapp: digits('whatsapp'),
      address_line: clean('address_line'),
      city: clean('city'),
      pincode: clean('pincode'),
    };
    if (patch.phone && patch.phone.length !== 10) return setMsg({ ok: false, text: 'Enter a valid 10-digit mobile number.' });
    setSaving(true);
    setMsg(null);
    const { error } = await supabase().from('profiles').update(patch).eq('id', me.id);
    setSaving(false);
    if (error) setMsg({ ok: false, text: friendlyError(error) });
    else {
      setP((old) => (old ? { ...old, ...patch } : old));
      setMsg({ ok: true, text: 'Profile saved.' });
    }
  }

  async function logout() {
    markGoogleSignedOut();
    await supabase().auth.signOut();
    localStorage.removeItem('luk-role');
    location.replace('/');
  }

  if (loading) return <AccountSkeleton />;
  if (!me || !p) return <div className="wrap py-16 text-bad">{msg?.text ?? 'Could not load your account.'}</div>;

  const id = ID_COPY[p.id_status];
  return (
    <div className="wrap py-10 lg:py-14">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">My account</p>
          <h1 className="mt-2 text-4xl font-bold">Hi {p.full_name?.split(' ')[0] ?? 'there'} 👋</h1>
          <p className="mt-1 text-dim">{p.email}</p>
        </div>
        <div className="flex gap-2">
          {atLeast(me.role, 'staff') && <a className="btn-outline" href="/admin">Open admin</a>}
          <button className="btn-ghost" onClick={logout}>Log out</button>
        </div>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_380px] items-start">
        <form onSubmit={save} className="card p-6 lg:p-8">
          <h2 className="text-xl font-bold">Contact details</h2>
          <p className="mt-1 text-sm text-dim">We use these on your rental slip and to reach you about bookings.</p>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <Field label="Full name" name="full_name" value={p.full_name} autoComplete="name" className="sm:col-span-2" />
            <Field label="Mobile" name="phone" value={p.phone} type="tel" autoComplete="tel-national" />
            <Field label="WhatsApp (if different)" name="whatsapp" value={p.whatsapp} type="tel" />
            <Field label="Address" name="address_line" value={p.address_line} autoComplete="street-address" className="sm:col-span-2" />
            <Field label="City" name="city" value={p.city} autoComplete="address-level2" />
            <Field label="PIN code" name="pincode" value={p.pincode} inputMode="numeric" autoComplete="postal-code" />
          </div>
          {msg && <p role="status" className={`mt-5 text-sm ${msg.ok ? 'text-brand-ink dark:text-brand' : 'text-bad'}`}>{msg.text}</p>}
          <button className="btn-primary mt-6" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        </form>

        <aside className="space-y-6">
          <div className="card p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">ID verification</h2>
              <span className={id.cls}>{id.badge}</span>
            </div>
            <p className="mt-3 text-sm text-dim leading-relaxed">{id.text}</p>
            {(p.id_status === 'none' || p.id_status === 'rejected') && (
              showId ? (
                <div className="mt-4"><IdUpload onDone={() => { setShowId(false); setP({ ...p, id_status: 'pending' }); }} /></div>
              ) : <button type="button" className="btn-outline btn-sm mt-4" onClick={() => setShowId(true)}>Upload ID now</button>
            )}
          </div>
          <ChangePassword />
        </aside>
      </div>

      <section id="bookings" className="mt-14 scroll-mt-24">
        <div className="flex items-end justify-between gap-4 mb-5">
          <h2 className="text-2xl font-bold">My bookings</h2>
          <a href="/rent" className="btn-outline btn-sm">+ New booking</a>
        </div>
        <MyBookings />
      </section>
    </div>
  );
}

function Field(props: {
  label: string;
  name: string;
  value: string | null;
  type?: string;
  autoComplete?: string;
  inputMode?: 'numeric' | 'text' | 'tel';
  className?: string;
}) {
  return (
    <div className={props.className}>
      <label className="label" htmlFor={props.name}>{props.label}</label>
      <input
        className="input"
        id={props.name}
        name={props.name}
        type={props.type ?? 'text'}
        defaultValue={props.value ?? ''}
        autoComplete={props.autoComplete}
        inputMode={props.inputMode}
      />
    </div>
  );
}

function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const next = String(f.get('next') ?? ''), again = String(f.get('again') ?? '');
    if (next.length < 8) return setMsg({ ok: false, text: 'New password must be at least 8 characters.' });
    if (next !== again) return setMsg({ ok: false, text: 'The two new passwords do not match.' });
    setBusy(true); setMsg(null);
    const { error } = await supabase().auth.updateUser({ password: next });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: friendlyError(error) });
    form.reset();
    setMsg({ ok: true, text: 'Password changed.' });
    setOpen(false);
  }

  return (
    <div className="card p-6">
      <h2 className="text-lg font-bold">Password</h2>
      {!open ? (
        <>
          {msg?.ok && <p role="status" className="mt-3 text-sm text-ok">{msg.text}</p>}
          <button type="button" className="btn-outline btn-sm mt-4" onClick={() => { setOpen(true); setMsg(null); }}>Change password</button>
        </>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label className="label" htmlFor="pw-next">New password</label>
            <input className="input" id="pw-next" name="next" type="password" autoComplete="new-password" minLength={8} required />
          </div>
          <div>
            <label className="label" htmlFor="pw-again">New password again</label>
            <input className="input" id="pw-again" name="again" type="password" autoComplete="new-password" minLength={8} required />
          </div>
          {msg && !msg.ok && <p role="alert" className="text-sm text-bad">{msg.text}</p>}
          <div className="flex gap-2">
            <button className="btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => { setOpen(false); setMsg(null); }}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
