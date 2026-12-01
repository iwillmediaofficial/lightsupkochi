import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase, friendlyError, atLeast, type Me } from '../../../lib/supabase';
import { toLocalInput, fmtDuration } from '../../../lib/cart';
import IdViewer from '../IdViewer';
import StaffIdCapture from '../StaffIdCapture';
import { PageHeader, useToast, inr } from '../ui';

type Customer = { id: string; full_name: string | null; phone: string | null; email: string | null; id_status: string; is_blacklisted: boolean; blacklist_reason: string | null; is_walkin: boolean };
type Pick = { type: 'product' | 'kit'; id: string; name: string; qty: number };
type Quote = { hours: number; subtotal: number; discount: number; total: number; deposit: number; available: boolean;
  lines: { type: string; id: string; name: string; net: number; base: number; available: boolean; free: number | null; rules: string[] }[];
  coupon: { valid: boolean; message: string | null; discount: number } | null };

const roundNow = () => { const d = new Date(); d.setSeconds(0, 0); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15); return d; };

export default function WalkIn({ me }: { me: Me }) {
  const toast = useToast();
  const [cust, setCust] = useState<Customer | null>(null);
  const [items, setItems] = useState<Pick[]>([]);
  const [start, setStart] = useState(() => toLocalInput(roundNow()));
  const [end, setEnd] = useState(() => toLocalInput(new Date(roundNow().getTime() + 24 * 3600_000)));
  const [coupon, setCoupon] = useState('');
  const [discount, setDiscount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refreshCustomer(id: string) {
    const { data } = await supabase().from('profiles').select('id, full_name, phone, email, id_status, is_blacklisted, blacklist_reason, is_walkin').eq('id', id).single();
    setCust(data as Customer);
  }

  useEffect(() => {
    if (!items.length || !cust) { setQuote(null); return; }
    const t = setTimeout(async () => {
      const { data, error } = await supabase().rpc('staff_quote', {
        p_customer: cust.id, p_items: items.map((i) => ({ type: i.type, id: i.id, qty: i.qty })),
        p_start: new Date(start).toISOString(), p_end: new Date(end).toISOString(), p_coupon: coupon || null,
      });
      if (error) { setQErr(friendlyError(error)); setQuote(null); } else { setQErr(null); setQuote(data as Quote); }
    }, 300);
    return () => clearTimeout(t);
  }, [items, start, end, coupon, cust?.id]);

  async function create() {
    if (!cust || !quote) return;
    setBusy(true);
    try {
      const { data, error } = await supabase().rpc('staff_create_booking', {
        p_customer: cust.id, p_items: items.map((i) => ({ type: i.type, id: i.id, qty: i.qty })),
        p_start: new Date(start).toISOString(), p_end: new Date(end).toISOString(), p_note: note || null, p_coupon: coupon || null,
        p_discount: Number(discount) || 0, p_discount_reason: discountReason || null,
      });
      if (error) throw error;
      toast(`Booking ${data.ref} confirmed. Hand over the gear next.`);
      location.hash = `#/bookings/${data.id}`;
    } catch (e) {
      toast(friendlyError(e).replace(/^[A-Z_]+:\s*/, ''), false);
    } finally {
      setBusy(false);
    }
  }

  const manualDisc = Number(discount) || 0;
  const total = quote ? Math.max(0, quote.total - manualDisc) : 0;
  const ready = cust && cust.id_status === 'verified' && !cust.is_blacklisted && quote?.available && !(quote.coupon && !quote.coupon.valid) && (!manualDisc || discountReason.trim());

  return (
    <>
      <PageHeader title="Walk-in booking" sub="For customers at the counter or on the phone. The booking is confirmed straight away." />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px] items-start">
        <div className="space-y-6">
          {/* 1. customer */}
          <section className="card p-5">
            <h2 className="font-bold mb-3">1 · Customer</h2>
            {cust ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex-1">
                    <p className="font-bold text-lg">{cust.full_name} {cust.is_walkin && <span className="badge-dim">walk-in</span>}</p>
                    <p className="text-sm text-dim">{cust.phone}{cust.email && ` · ${cust.email}`}</p>
                  </div>
                  <button className="btn-ghost btn-sm" onClick={() => setCust(null)}>Change</button>
                </div>
                {cust.is_blacklisted && <p className="rounded-lg bg-bad/10 text-bad px-3 py-2 text-sm font-semibold">⚠ Blacklisted: {cust.blacklist_reason}</p>}
                {cust.id_status === 'verified' ? <IdViewer customerId={cust.id} me={me} /> : (
                  <div className="rounded-xl border border-warn/40 bg-warn/5 p-4 space-y-3">
                    <p className="text-sm font-semibold text-warn">ID needed before the booking can be confirmed.</p>
                    {cust.id_status === 'pending' && <><p className="text-xs text-dim">The customer uploaded an ID online. Check it and verify:</p><IdViewer customerId={cust.id} me={me} /></>}
                    <p className="text-xs text-dim">{cust.id_status === 'pending' ? 'Or photograph the original now:' : 'Photograph the original ID now:'}</p>
                    <StaffIdCapture customerId={cust.id} onDone={() => { toast('ID saved and verified'); refreshCustomer(cust.id); }} />
                  </div>
                )}
              </div>
            ) : <CustomerPicker onPick={(c) => setCust(c)} />}
          </section>

          {/* 2. items */}
          <section className="card p-5">
            <h2 className="font-bold mb-3">2 · Gear</h2>
            <ItemSearch onAdd={(p) => setItems((x) => x.some((i) => i.id === p.id) ? x.map((i) => (i.id === p.id ? { ...i, qty: i.qty + 1 } : i)) : [...x, { ...p, qty: 1 }])} />
            {items.length > 0 && (
              <ul className="mt-4 divide-y divide-line">
                {items.map((i) => {
                  const l = quote?.lines.find((x) => x.id === i.id);
                  return (
                    <li key={i.id} className="py-2.5 flex items-center gap-3">
                      <span className="flex-1 min-w-0">
                        <span className="font-semibold">{i.type === 'kit' && 'Kit: '}{i.name}</span>
                        {l && !l.available && <span className="block text-xs text-bad font-bold">Not available{l.free != null ? ` (${l.free} free)` : ''}</span>}
                        {l && l.rules.length > 0 && <span className="block text-xs text-ok">🏷 {l.rules.join(' + ')}</span>}
                      </span>
                      <input className="input h-9 w-16" type="number" min={1} max={20} value={i.qty} aria-label="Quantity"
                        onChange={(e) => setItems((x) => x.map((y) => (y.id === i.id ? { ...y, qty: Math.max(1, Number(e.target.value) || 1) } : y)))} />
                      <span className="w-20 text-right font-semibold">{l ? inr(l.net) : '…'}</span>
                      <button className="btn-ghost btn-sm" onClick={() => setItems((x) => x.filter((y) => y.id !== i.id))} aria-label={`Remove ${i.name}`}>✕</button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 3. time */}
          <section className="card p-5">
            <h2 className="font-bold mb-3">3 · Time</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="label" htmlFor="wi-start">Pickup</label><input id="wi-start" className="input" type="datetime-local" step={900} value={start}
                onChange={(e) => { if (!e.target.value) return; const dur = new Date(end).getTime() - new Date(start).getTime(); setStart(e.target.value); setEnd(toLocalInput(new Date(new Date(e.target.value).getTime() + Math.max(dur, 3600_000)))); }} /></div>
              <div><label className="label" htmlFor="wi-end">Return</label><input id="wi-end" className="input" type="datetime-local" step={900} value={end} min={start} onChange={(e) => e.target.value && setEnd(e.target.value)} /></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {[6, 12, 24, 48, 72, 168].map((h) => (
                <button key={h} className="btn-outline btn-sm" onClick={() => setEnd(toLocalInput(new Date(new Date(start).getTime() + h * 3600_000)))}>{h < 24 ? `${h} h` : h === 168 ? '1 week' : `${h / 24} day${h > 24 ? 's' : ''}`}</button>
              ))}
            </div>
            <input className="input mt-3" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
          </section>
        </div>

        {/* summary */}
        <aside className="card p-5 space-y-4 xl:sticky xl:top-6">
          <h2 className="font-bold text-lg">Summary</h2>
          {qErr && <p className="text-sm text-bad">{qErr}</p>}
          {!quote ? <p className="text-sm text-dim">Choose a customer and gear to see the price.</p> : (
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-dim">Time</dt><dd>{fmtDuration(quote.hours)}</dd></div>
              <div className="flex justify-between"><dt className="text-dim">Rental</dt><dd>{inr(quote.subtotal)}</dd></div>
              {quote.discount > 0 && <div className="flex justify-between text-ok"><dt>Discounts</dt><dd>− {inr(quote.discount)}</dd></div>}
              {quote.coupon?.valid && <div className="flex justify-between text-ok"><dt>Coupon</dt><dd>− {inr(quote.coupon.discount)}</dd></div>}
              {manualDisc > 0 && <div className="flex justify-between text-ok"><dt>Manual discount</dt><dd>− {inr(manualDisc)}</dd></div>}
              <div className="flex justify-between border-t border-line pt-2 text-base font-bold"><dt>Total</dt><dd className="font-display text-2xl">{inr(total)}</dd></div>
              {quote.deposit > 0 && <div className="flex justify-between"><dt className="text-dim">Deposit to collect</dt><dd>{inr(quote.deposit)}</dd></div>}
            </dl>
          )}
          <input className="input h-10 uppercase" placeholder="Coupon code" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} aria-label="Coupon code" />
          {quote?.coupon && !quote.coupon.valid && <p className="text-xs text-bad">{quote.coupon.message}</p>}
          {atLeast(me.role, 'manager') && (
            <div className="grid grid-cols-[110px_1fr] gap-2">
              <input className="input h-10" type="number" min={0} placeholder="₹ off" value={discount} onChange={(e) => setDiscount(e.target.value)} aria-label="Manual discount" />
              <input className="input h-10" placeholder="Reason for discount" value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} aria-label="Discount reason" />
            </div>
          )}
          <button className="btn-primary w-full h-12" disabled={!ready || busy} onClick={create}>{busy ? 'Creating…' : 'Confirm booking'}</button>
          {cust && cust.id_status !== 'verified' && <p className="text-xs text-warn">Save the customer's ID first.</p>}
        </aside>
      </div>
    </>
  );
}

function CustomerPicker({ onPick }: { onPick: (c: Customer) => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const res = useQuery({
    queryKey: ['cust-pick', q],
    enabled: q.trim().length >= 3,
    queryFn: async () => {
      const s = q.trim().replace(/[%,()]/g, ' ');
      const { data } = await supabase().from('profiles').select('id, full_name, phone, email, id_status, is_blacklisted, blacklist_reason, is_walkin')
        .eq('role', 'customer').or(`phone.ilike.%${s.replace(/\D/g, '') || s}%,full_name.ilike.%${s}%,email.ilike.%${s}%`).limit(8);
      return (data ?? []) as Customer[];
    },
  });

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim() || null;
    const { data, error } = await supabase().rpc('staff_upsert_customer', { p_name: v('name'), p_phone: v('phone'), p_email: v('email'), p_address: v('address'), p_city: v('city'), p_pincode: v('pincode') });
    if (error) return toast(friendlyError(error), false);
    const { data: c } = await supabase().from('profiles').select('id, full_name, phone, email, id_status, is_blacklisted, blacklist_reason, is_walkin').eq('id', data).single();
    onPick(c as Customer);
  }

  if (creating) {
    return (
      <form onSubmit={create} className="grid gap-2 sm:grid-cols-2">
        <input name="name" className="input" placeholder="Full name *" required aria-label="Full name" />
        <input name="phone" className="input" placeholder="Mobile *" required inputMode="tel" defaultValue={/^\d{10}$/.test(q.trim()) ? q.trim() : ''} aria-label="Mobile" />
        <input name="email" className="input sm:col-span-2" type="email" placeholder="Email (optional: links their bookings if they sign up later)" aria-label="Email" />
        <input name="address" className="input sm:col-span-2" placeholder="Address" aria-label="Address" />
        <input name="city" className="input" placeholder="City" defaultValue="Kochi" aria-label="City" />
        <input name="pincode" className="input" placeholder="PIN code" inputMode="numeric" aria-label="PIN code" />
        <div className="sm:col-span-2 flex gap-2"><button className="btn-dark">Save customer</button><button type="button" className="btn-ghost" onClick={() => setCreating(false)}>Back to search</button></div>
      </form>
    );
  }
  return (
    <div>
      <input className="input" placeholder="Search by mobile, name or email" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Search customer" />
      {res.data && (
        <ul className="mt-2 divide-y divide-line">
          {res.data.map((c) => (
            <li key={c.id}><button className="w-full text-left py-2.5 px-1 hover:bg-soft rounded-lg" onClick={() => onPick(c)}>
              <b>{c.full_name ?? '—'}</b> <span className="text-dim text-sm">{c.phone} {c.email}</span>
              <span className={`ml-2 ${c.id_status === 'verified' ? 'badge-ok' : 'badge-dim'}`}>ID {c.id_status}</span>
              {c.is_blacklisted && <span className="badge-bad ml-1">blacklisted</span>}
            </button></li>
          ))}
          {res.data.length === 0 && <li className="py-2 text-sm text-dim">No customer found.</li>}
        </ul>
      )}
      <button className="btn-outline btn-sm mt-3" onClick={() => setCreating(true)}>+ New customer</button>
    </div>
  );
}

function ItemSearch({ onAdd }: { onAdd: (p: { type: 'product' | 'kit'; id: string; name: string }) => void }) {
  const [q, setQ] = useState('');
  const res = useQuery({
    queryKey: ['item-pick', q],
    enabled: q.trim().length >= 2,
    queryFn: async () => {
      const s = q.trim().replace(/[%,()]/g, ' ');
      const [p, k] = await Promise.all([
        supabase().from('products').select('id, name, day_rate, brand').or(`name.ilike.%${s}%,brand.ilike.%${s}%`).order('name').limit(8),
        supabase().from('kits').select('id, name, day_rate').ilike('name', `%${s}%`).limit(4),
      ]);
      return [...(k.data ?? []).map((x) => ({ ...x, type: 'kit' as const })), ...(p.data ?? []).map((x) => ({ ...x, type: 'product' as const }))];
    },
  });
  return (
    <div>
      <input className="input" placeholder="Search gear: fx3, aputure, 50mm…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search gear" />
      {res.data && q.trim().length >= 2 && (
        <ul className="mt-2 card divide-y divide-line max-h-64 overflow-y-auto">
          {res.data.map((p) => (
            <li key={p.type + p.id}><button className="w-full text-left px-3 py-2 hover:bg-soft flex justify-between" onClick={() => { onAdd({ type: p.type, id: p.id, name: p.name }); setQ(''); }}>
              <span>{p.type === 'kit' && <span className="badge-dim mr-1">Kit</span>}{p.name}</span><span className="text-dim text-sm">{inr(p.day_rate)}/day</span>
            </button></li>
          ))}
          {res.data.length === 0 && <li className="px-3 py-2 text-sm text-dim">Nothing found.</li>}
        </ul>
      )}
    </div>
  );
}
