import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { supabase, friendlyError } from '../../lib/supabase';
import { imageUrl, inr } from '../../lib/catalog';
import { readCart, writeCart, clearCart, onCartChange, toLocalInput, defaultStart, fmtWhen, fmtDuration, type Cart } from '../../lib/cart';
import IdUpload from '../account/IdUpload';

type Line = {
  type: 'product' | 'kit'; id: string; name: string; slug: string; qty: number; hours: number; day: number; hour: number;
  min_hours: number; base: number; discount: number; net: number; rules: string[]; deposit: number; available: boolean; free: number | null;
};
type Quote = {
  hours: number; lines: Line[]; subtotal: number; discount: number; total: number; deposit: number; available: boolean;
  coupon: { code: string; valid: boolean; discount: number; message: string | null } | null;
};
type Profile = {
  id: string; full_name: string | null; phone: string | null; address_line: string | null; city: string | null; pincode: string | null;
  id_status: 'none' | 'pending' | 'verified' | 'rejected'; terms_accepted_at: string | null; is_blacklisted: boolean;
};

const DURATIONS = [
  { label: '6 hours', h: 6 }, { label: '12 hours', h: 12 }, { label: '1 day', h: 24 },
  { label: '2 days', h: 48 }, { label: '3 days', h: 72 }, { label: '1 week', h: 168 },
];

export default function BookApp() {
  const [cart, setCart] = useState<Cart>(() => readCart());
  const [quote, setQuote] = useState<Quote | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [couponInput, setCouponInput] = useState(cart.coupon);
  const [note, setNote] = useState('');
  const [session, setSession] = useState<boolean | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [rejectReason, setRejectReason] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ ref: string; total: number; start: string } | null>(null);
  const seq = useRef(0);

  // default times: next full hour + 1 day
  useEffect(() => {
    if (!cart.start || !cart.end || new Date(cart.start) < new Date(Date.now() - 5 * 60_000)) {
      const s = defaultStart();
      update({ start: s.toISOString(), end: new Date(s.getTime() + 24 * 3600_000).toISOString() });
    }
    return onCartChange(() => setCart(readCart()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // who is booking?
  useEffect(() => {
    (async () => {
      const { data } = await supabase().auth.getSession();
      setSession(!!data.session);
      if (data.session) await loadProfile();
    })();
  }, []);

  async function loadProfile() {
    const { data } = await supabase().auth.getUser();
    if (!data.user) return;
    const { data: p } = await supabase()
      .from('profiles')
      .select('id, full_name, phone, address_line, city, pincode, id_status, terms_accepted_at, is_blacklisted')
      .eq('id', data.user.id)
      .single();
    setProfile(p as Profile);
    if (p?.id_status === 'rejected') {
      const { data: d } = await supabase().from('id_documents').select('reject_reason').eq('user_id', data.user.id).order('created_at', { ascending: false }).limit(1);
      setRejectReason(d?.[0]?.reject_reason ?? null);
    }
  }

  function update(patch: Partial<Cart>) {
    const next = { ...readCart(), ...patch };
    writeCart(next);
    setCart(next);
  }

  // live quote (debounced)
  useEffect(() => {
    if (!cart.items.length || !cart.start || !cart.end) { setQuote(null); return; }
    if (new Date(cart.end) <= new Date(cart.start)) { setQErr('Return time must be after pickup time'); setQuote(null); return; }
    const my = ++seq.current;
    setQuoting(true);
    const t = setTimeout(async () => {
      const { data, error } = await supabase().rpc('quote_price', {
        p_items: cart.items.map((i) => ({ type: i.type, id: i.id, qty: i.qty })),
        p_start: cart.start, p_end: cart.end, p_coupon: cart.coupon || null,
      });
      if (my !== seq.current) return;
      setQuoting(false);
      if (error) { setQErr(friendlyError(error)); setQuote(null); }
      else { setQErr(null); setQuote(data as Quote); }
    }, 350);
    return () => clearTimeout(t);
  }, [cart.items, cart.start, cart.end, cart.coupon, session]);

  const lineFor = (id: string, type: string) => quote?.lines.find((l) => l.id === id && l.type === type);
  const startLocal = cart.start ? toLocalInput(new Date(cart.start)) : '';
  const endLocal = cart.end ? toLocalInput(new Date(cart.end)) : '';
  const minLocal = toLocalInput(new Date(Date.now() + 10 * 60_000));

  const needs = useMemo(() => {
    if (!profile) return null;
    return {
      details: !(profile.full_name && profile.phone && profile.address_line && profile.city && profile.pincode),
      id: !(profile.id_status === 'pending' || profile.id_status === 'verified'),
      terms: !profile.terms_accepted_at,
    };
  }, [profile]);

  const canBook = !!quote && quote.available && !quoting && needs && !needs.details && !needs.id && (!needs.terms || terms) && !(quote.coupon && !quote.coupon.valid);

  async function placeBooking() {
    setError(null);
    setPlacing(true);
    try {
      if (needs?.terms) {
        const { error: e } = await supabase().rpc('accept_terms');
        if (e) throw e;
      }
      const { data, error: e } = await supabase().rpc('create_booking', {
        p_items: cart.items.map((i) => ({ type: i.type, id: i.id, qty: i.qty })),
        p_start: cart.start, p_end: cart.end, p_note: note || null, p_coupon: cart.coupon || null,
      });
      if (e) throw e;
      setDone({ ref: data.ref, total: Number(data.total), start: cart.start! });
      clearCart();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      const m = friendlyError(e).replace(/^[A-Z_]+:\s*/, '');
      setError(m);
      loadProfile();
    } finally {
      setPlacing(false);
    }
  }

  /* -------------------------------------------------------------- success */
  if (done) {
    return (
      <div className="wrap py-16 max-w-xl text-center">
        <div className="mx-auto size-16 rounded-full bg-brand grid place-items-center text-3xl">✓</div>
        <h1 className="mt-6 text-4xl font-bold">Booking received!</h1>
        <p className="mt-3 text-dim">Reference <b className="text-ink font-mono">{done.ref}</b></p>
        <div className="card mt-8 p-6 text-left space-y-2 text-sm">
          <p>📅 Pickup <b>{fmtWhen(done.start)}</b> at our Vyttila shop</p>
          <p>💰 Estimated total <b>{inr(done.total)}</b>, paid at the shop</p>
          <p>⏳ Our team will confirm your booking shortly. You will get an email, and you can track it in your account.</p>
        </div>
        <div className="mt-8 flex justify-center gap-2">
          <a href="/account#bookings" className="btn-primary">View my bookings</a>
          <a href="/rent" className="btn-outline">Keep browsing</a>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------- empty cart */
  if (!cart.items.length) {
    return (
      <div className="wrap py-20 text-center max-w-md">
        <h1 className="text-3xl font-bold">Your booking is empty</h1>
        <p className="mt-3 text-dim">Add cameras, lenses, lights or a kit, then choose your pickup and return time here.</p>
        <a href="/rent" className="btn-primary mt-8">Browse gear</a>
      </div>
    );
  }

  /* ---------------------------------------------------------------- main */
  return (
    <div className="wrap py-10">
      <p className="eyebrow">Your booking</p>
      <h1 className="mt-2 text-4xl font-bold">Choose your times</h1>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_400px] items-start">
        <div className="space-y-6">
          {/* times */}
          <section className="card p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="start">Pickup</label>
                <input id="start" type="datetime-local" className="input" min={minLocal} step={900} value={startLocal}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const s = new Date(e.target.value);
                    const dur = cart.start && cart.end ? new Date(cart.end).getTime() - new Date(cart.start).getTime() : 24 * 3600_000;
                    update({ start: s.toISOString(), end: new Date(s.getTime() + Math.max(dur, 3600_000)).toISOString() });
                  }} />
              </div>
              <div>
                <label className="label" htmlFor="end">Return</label>
                <input id="end" type="datetime-local" className="input" min={startLocal} step={900} value={endLocal}
                  onChange={(e) => e.target.value && update({ end: new Date(e.target.value).toISOString() })} />
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2" aria-label="Quick durations">
              {DURATIONS.map((d) => (
                <button key={d.h} type="button" className="btn-outline btn-sm"
                  onClick={() => cart.start && update({ end: new Date(new Date(cart.start).getTime() + d.h * 3600_000).toISOString() })}>
                  {d.label}
                </button>
              ))}
            </div>
            <p className="mt-4 text-sm text-dim">
              {quote ? <>Rental time: <b className="text-ink">{fmtDuration(quote.hours)}</b> · open 24 hours, pick up and return any time</> : qErr ? <span className="text-bad">{qErr}</span> : 'Calculating…'}
            </p>
          </section>

          {/* items */}
          <section className="card divide-y divide-line">
            {cart.items.map((it) => {
              const l = lineFor(it.id, it.type);
              return (
                <div key={it.type + it.id} className="p-4 flex gap-4">
                  <a href={it.type === 'kit' ? `/kits/${it.slug}` : `/product/${it.slug}`} className="size-20 shrink-0 rounded-xl overflow-hidden bg-soft">
                    {imageUrl(it.img, 400) && <img src={imageUrl(it.img, 400)!} alt="" className="size-full object-cover" />}
                  </a>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold leading-snug">{it.name}{it.type === 'kit' && <span className="badge-dim ml-2">Kit</span>}</p>
                        {l && <p className="text-xs text-dim mt-0.5">{inr(l.day)}/day · {inr(l.hour)}/hr{l.hours > (quote?.hours ?? 0) && ` · minimum ${l.min_hours} h`}</p>}
                      </div>
                      <div className="text-right shrink-0">
                        {l ? (
                          <>
                            {l.discount > 0 && <p className="text-xs text-dim line-through">{inr(l.base)}</p>}
                            <p className="font-bold">{inr(l.net)}</p>
                          </>
                        ) : <p className="text-dim">…</p>}
                      </div>
                    </div>
                    {l && l.rules.length > 0 && <p className="mt-1 text-xs text-ok font-semibold">🏷 {l.rules.join(' + ')}</p>}
                    {l && !l.available && <p className="mt-1 text-xs text-bad font-bold">Not available for these times{l.free != null ? ` (${l.free} free)` : ''}. Try other times or remove it.</p>}
                    <div className="mt-3 flex items-center gap-3">
                      <div className="flex items-center rounded-lg border border-line" role="group" aria-label={`Quantity of ${it.name}`}>
                        <button type="button" className="h-8 w-8 font-bold disabled:opacity-30" disabled={it.qty <= 1}
                          onClick={() => update({ items: cart.items.map((x) => (x === it ? { ...x, qty: x.qty - 1 } : x)) })} aria-label="Fewer">−</button>
                        <span className="w-7 text-center text-sm font-bold">{it.qty}</span>
                        <button type="button" className="h-8 w-8 font-bold disabled:opacity-30" disabled={it.qty >= 10}
                          onClick={() => update({ items: cart.items.map((x) => (x === it ? { ...x, qty: x.qty + 1 } : x)) })} aria-label="More">+</button>
                      </div>
                      <button type="button" className="text-xs font-bold text-dim hover:text-bad" onClick={() => update({ items: cart.items.filter((x) => x !== it) })}>Remove</button>
                    </div>
                  </div>
                </div>
              );
            })}
            <div className="p-4"><a href="/rent" className="text-sm font-bold hover:underline">+ Add more gear</a></div>
          </section>

          <section className="card p-6">
            <label className="label" htmlFor="note">Note for the shop (optional)</label>
            <textarea id="note" className="input min-h-20" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Need extra batteries, or will pick up late night" />
          </section>
        </div>

        {/* summary + checkout */}
        <aside className="space-y-4 lg:sticky lg:top-24">
          <section className="card p-6">
            <h2 className="font-bold text-lg">Summary</h2>
            {quote ? (
              <dl className="mt-4 space-y-2 text-sm">
                <Row k="Rental" v={inr(quote.subtotal)} />
                {quote.discount > 0 && <Row k="Discounts" v={`− ${inr(quote.discount)}`} cls="text-ok" />}
                {quote.coupon?.valid && <Row k={`Coupon ${quote.coupon.code}`} v={`− ${inr(quote.coupon.discount)}`} cls="text-ok" />}
                <div className="border-t border-line pt-3 flex justify-between items-baseline">
                  <dt className="font-bold">Total</dt><dd className="font-display text-3xl font-bold">{inr(quote.total)}</dd>
                </div>
                {quote.deposit > 0 && <Row k="Refundable deposit (at pickup)" v={inr(quote.deposit)} />}
              </dl>
            ) : <p className="mt-4 text-sm text-dim">{qErr ?? 'Calculating…'}</p>}

            <form className="mt-4 flex gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); update({ coupon: couponInput.trim().toUpperCase() }); }}>
              <input className="input h-10 uppercase" placeholder="Coupon code" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} aria-label="Coupon code" />
              {cart.coupon ? <button type="button" className="btn-ghost btn-sm h-10" onClick={() => { setCouponInput(''); update({ coupon: '' }); }}>Remove</button>
                : <button className="btn-outline btn-sm h-10">Apply</button>}
            </form>
            {quote?.coupon && !quote.coupon.valid && <p className="mt-2 text-xs text-bad">{quote.coupon.message}</p>}
            <p className="mt-4 text-xs text-dim">No online payment. Pay at the shop when you pick up.</p>
          </section>

          {/* checkout steps */}
          <section className="card p-6">
            {session === null ? <p className="text-sm text-dim">Loading…</p> : !session ? (
              <>
                <h2 className="font-bold text-lg">Almost there</h2>
                <p className="mt-2 text-sm text-dim">Log in or create an account to send this booking. Your items stay saved.</p>
                <a href={`/login?next=${encodeURIComponent('/book')}`} className="btn-primary w-full mt-4 h-12">Log in to book</a>
                <a href={`/signup?next=${encodeURIComponent('/book')}`} className="btn-outline w-full mt-2">Create account</a>
              </>
            ) : !profile || !needs ? <p className="text-sm text-dim">Loading your details…</p> : profile.is_blacklisted ? (
              <p className="text-sm text-bad">Your account cannot place online bookings. Please contact the shop.</p>
            ) : (
              <div className="space-y-5">
                {needs.details && <DetailsForm profile={profile} onSaved={loadProfile} />}
                {!needs.details && needs.id && (
                  <div>
                    <h2 className="font-bold text-lg">Upload your ID (one time)</h2>
                    <p className="mt-1 mb-4 text-sm text-dim">Needed once for your account. Next time you book in one tap.</p>
                    <IdUpload onDone={loadProfile} rejectedReason={rejectReason} />
                  </div>
                )}
                {!needs.details && !needs.id && (
                  <>
                    <div>
                      <h2 className="font-bold text-lg">Confirm booking</h2>
                      <p className="mt-1 text-sm text-dim">Booking as <b className="text-ink">{profile.full_name}</b> · {profile.phone}</p>
                      {profile.id_status === 'pending' && <p className="mt-1 text-xs text-warn">Your ID is being checked. We will verify it before confirming.</p>}
                    </div>
                    {needs.terms && (
                      <label className="flex gap-3 text-sm cursor-pointer">
                        <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand-ink)]" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
                        <span>I agree to the <a href="/terms" target="_blank" className="link">rental terms</a> and <a href="/privacy" target="_blank" className="link">privacy policy</a>: I return the gear on time and in the same condition.</span>
                      </label>
                    )}
                    {error && <p role="alert" className="rounded-xl bg-bad/10 text-bad text-sm px-3.5 py-2.5">{error}</p>}
                    {quote && !quote.available && <p className="text-sm text-bad">Some items are not available for these times.</p>}
                    <button type="button" className="btn-primary w-full h-12 text-[15px]" disabled={!canBook || placing} onClick={placeBooking}>
                      {placing ? 'Sending…' : quote ? `Book now · ${inr(quote.total)}` : 'Book now'}
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Row({ k, v, cls = '' }: { k: string; v: string; cls?: string }) {
  return <div className={`flex justify-between gap-4 ${cls}`}><dt className="text-dim">{k}</dt><dd className="font-semibold">{v}</dd></div>;
}

function DetailsForm({ profile, onSaved }: { profile: Profile; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim() || null;
    const phone = String(f.get('phone') ?? '').replace(/\D/g, '').slice(-10);
    if (phone.length !== 10) return setErr('Enter a valid 10-digit mobile number.');
    const pin = v('pincode');
    if (!pin || !/^\d{6}$/.test(pin)) return setErr('Enter a valid 6-digit PIN code.');
    setBusy(true);
    const { error } = await supabase().from('profiles').update({ full_name: v('full_name'), phone, address_line: v('address_line'), city: v('city'), pincode: pin }).eq('id', profile.id);
    setBusy(false);
    if (error) setErr(friendlyError(error));
    else onSaved();
  }
  return (
    <form onSubmit={save} className="space-y-3">
      <h2 className="font-bold text-lg">Your details</h2>
      <p className="text-sm text-dim">Once only. Printed on your rental slip.</p>
      <input className="input" name="full_name" placeholder="Full name" defaultValue={profile.full_name ?? ''} required autoComplete="name" aria-label="Full name" />
      <input className="input" name="phone" type="tel" placeholder="Mobile (WhatsApp)" defaultValue={profile.phone ?? ''} required autoComplete="tel-national" aria-label="Mobile" />
      <input className="input" name="address_line" placeholder="Address" defaultValue={profile.address_line ?? ''} required autoComplete="street-address" aria-label="Address" />
      <div className="grid grid-cols-2 gap-2">
        <input className="input" name="city" placeholder="City" defaultValue={profile.city ?? ''} required autoComplete="address-level2" aria-label="City" />
        <input className="input" name="pincode" placeholder="PIN code" inputMode="numeric" defaultValue={profile.pincode ?? ''} required autoComplete="postal-code" aria-label="PIN code" />
      </div>
      {err && <p className="text-sm text-bad">{err}</p>}
      <button className="btn-dark w-full" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
    </form>
  );
}
