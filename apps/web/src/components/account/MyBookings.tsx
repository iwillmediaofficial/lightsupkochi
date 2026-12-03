import { useEffect, useState } from 'react';
import { supabase, friendlyError } from '../../lib/supabase';
import { inr } from '../../lib/catalog';
import { fmtWhen } from '../../lib/cart';
import ExtendBooking from './ExtendBooking';
import { BookingsSkeleton } from '../Skeleton';

type Item = { id: string; qty: number; line_total: number; due_at: string; status: string; parent_item_id: string | null; product: { name: string; slug: string } | null; kit: { name: string; slug: string } | null };
type Booking = {
  id: string; ref: string; status: string; pickup_at: string; return_at: string; total: number; deposit_total: number;
  discount_total: number; subtotal: number; customer_note: string | null; decision_reason: string | null; created_at: string; booking_items: Item[];
  rental_slips: { id: string; kind: string; version: number }[];
  extension_requests: { id: string; status: string; extra_amount: number; decision_reason: string | null; created_at: string }[];
};

export const STATUS: Record<string, { label: string; cls: string; hint: string }> = {
  pending: { label: 'Waiting for approval', cls: 'badge-warn', hint: 'We will confirm shortly.' },
  approved: { label: 'Confirmed', cls: 'badge-ok', hint: 'See you at pickup!' },
  active: { label: 'With you', cls: 'badge-brand', hint: 'Please return on time.' },
  completed: { label: 'Completed', cls: 'badge-dim', hint: 'Thanks for renting with us.' },
  rejected: { label: 'Not approved', cls: 'badge-bad', hint: '' },
  cancelled: { label: 'Cancelled', cls: 'badge-dim', hint: '' },
  no_show: { label: 'No show', cls: 'badge-bad', hint: '' },
};

export default function MyBookings() {
  const [rows, setRows] = useState<Booking[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [extending, setExtending] = useState<string | null>(null);

  async function load() {
    // Only the signed-in person's own bookings (staff accounts can read all bookings, so filter explicitly)
    const { data: u } = await supabase().auth.getUser();
    if (!u.user) return setErr('Please log in again.');
    const { data, error } = await supabase()
      .from('bookings')
      .select('id, ref, status, pickup_at, return_at, total, deposit_total, discount_total, subtotal, customer_note, decision_reason, created_at, booking_items(id, qty, line_total, due_at, status, parent_item_id, product:products(name, slug), kit:kits(name, slug)), rental_slips(id, kind, version), extension_requests(id, status, extra_amount, decision_reason, created_at)')
      .eq('customer_id', u.user.id)
      .order('created_at', { ascending: false })
      .order('created_at', { referencedTable: 'booking_items' })
      .limit(50);
    if (error) setErr(friendlyError(error));
    else setRows(data as unknown as Booking[]);
  }
  useEffect(() => { load(); }, []);

  async function cancel(b: Booking) {
    if (!confirm(`Cancel booking ${b.ref}?`)) return;
    const { error } = await supabase().rpc('cancel_my_booking', { p_booking: b.id, p_reason: null });
    if (error) alert(friendlyError(error));
    load();
  }

  if (err) return <p className="text-bad text-sm">{err}</p>;
  if (!rows) return <BookingsSkeleton />;
  if (!rows.length)
    return (
      <div className="card p-8 text-center">
        <p className="font-bold">No bookings yet</p>
        <p className="mt-1 text-sm text-dim">Find your gear and book it in a minute.</p>
        <a href="/rent" className="btn-primary mt-5">Browse gear</a>
      </div>
    );

  const upcoming = rows.filter((b) => ['pending', 'approved', 'active'].includes(b.status));
  const past = rows.filter((b) => !upcoming.includes(b));

  const card = (b: Booking) => {
    const s = STATUS[b.status] ?? { label: b.status, cls: 'badge-dim', hint: '' };
    const top = b.booking_items.filter((i) => !i.parent_item_id);
    const isOpen = open === b.id;
    return (
      <li key={b.id} className="card overflow-hidden">
        <button type="button" className="w-full text-left p-5 flex flex-wrap items-start gap-4 hover:bg-soft/40" onClick={() => setOpen(isOpen ? null : b.id)} aria-expanded={isOpen}>
          <div className="flex-1 min-w-[220px]">
            <div className="flex items-center gap-2 flex-wrap"><span className="font-mono text-sm font-bold">{b.ref}</span><span className={s.cls}>{s.label}</span></div>
            <p className="mt-2 font-semibold">{top.map((i) => `${i.kit?.name ?? i.product?.name}${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ')}</p>
            <p className="mt-1 text-sm text-dim">{fmtWhen(b.pickup_at)} → {fmtWhen(b.return_at)}</p>
          </div>
          <div className="text-right"><p className="font-display text-xl font-bold">{inr(b.total)}</p><p className="text-xs text-dim">{isOpen ? 'Hide ▲' : 'Details ▼'}</p></div>
        </button>
        {isOpen && (
          <div className="border-t border-line p-5 space-y-4 text-sm">
            {s.hint && <p className="text-dim">{s.hint}</p>}
            {b.decision_reason && <p className="rounded-lg bg-soft px-3 py-2">Note from the shop: {b.decision_reason}</p>}
            <ul className="divide-y divide-line">
              {top.map((i) => (
                <li key={i.id} className="py-2">
                  <div className="flex justify-between gap-3">
                    <span>{i.kit?.name ?? i.product?.name} {i.qty > 1 && `×${i.qty}`}</span><span className="font-semibold">{inr(i.line_total)}</span>
                  </div>
                  {i.kit && <p className="text-xs text-dim">Includes {b.booking_items.filter((c) => c.parent_item_id === i.id).map((c) => `${c.product?.name}${c.qty > 1 ? ` ×${c.qty}` : ''}`).join(', ')}</p>}
                  {i.due_at !== b.return_at && <p className="text-xs text-dim">Return by {fmtWhen(i.due_at)}</p>}
                </li>
              ))}
            </ul>
            <dl className="space-y-1">
              <div className="flex justify-between"><dt className="text-dim">Rental</dt><dd>{inr(b.subtotal)}</dd></div>
              {b.discount_total > 0 && <div className="flex justify-between text-ok"><dt>Discounts</dt><dd>− {inr(b.discount_total)}</dd></div>}
              <div className="flex justify-between font-bold"><dt>Total (pay at shop)</dt><dd>{inr(b.total)}</dd></div>
              {b.deposit_total > 0 && <div className="flex justify-between"><dt className="text-dim">Refundable deposit</dt><dd>{inr(b.deposit_total)}</dd></div>}
            </dl>
            {b.customer_note && <p className="text-dim">Your note: {b.customer_note}</p>}
            {b.rental_slips.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {b.rental_slips.map((sl) => <a key={sl.id} href={`/slip?id=${sl.id}`} className="btn-outline btn-sm capitalize">{sl.kind} slip{sl.version > 1 ? ` v${sl.version}` : ''}</a>)}
              </div>
            )}
            {b.status === 'pending' && <button type="button" className="btn-ghost btn-sm text-bad" onClick={() => cancel(b)}>Cancel booking</button>}
            {['approved', 'active'].includes(b.status) && (() => {
              const reqs = [...(b.extension_requests ?? [])].sort((x, y) => y.created_at.localeCompare(x.created_at));
              const pending = reqs.find((r) => r.status === 'pending');
              const last = reqs.find((r) => r.status !== 'pending' && r.status !== 'cancelled');
              return (
                <div className="rounded-xl bg-soft p-4 space-y-3">
                  {last && (
                    <p className={last.status === 'rejected' ? 'text-bad' : 'text-ok'}>
                      {last.status === 'rejected' ? `Extension not approved: ${last.decision_reason ?? ''}` : `Extension ${last.status === 'partially_approved' ? 'partly ' : ''}confirmed · extra ${inr(last.extra_amount)}`}
                    </p>
                  )}
                  {pending ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="badge-warn">Extension requested · waiting for the shop</span>
                      <button type="button" className="text-xs font-bold text-dim hover:text-bad" onClick={async () => {
                        const { error } = await supabase().rpc('cancel_extension', { p_request: pending.id });
                        if (error) alert(friendlyError(error)); load();
                      }}>Cancel request</button>
                    </div>
                  ) : extending === b.id ? (
                    <ExtendBooking bookingId={b.id}
                      items={top.map((i) => ({ id: i.id, name: i.kit?.name ?? i.product?.name ?? '', qty: i.qty, due_at: i.due_at, status: i.status }))}
                      onDone={() => { setExtending(null); load(); }} onCancel={() => setExtending(null)} />
                  ) : (
                    <button type="button" className="btn-outline btn-sm" onClick={() => setExtending(b.id)}>Need more time? Request an extension</button>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-8">
      {upcoming.length > 0 && <div><h3 className="text-sm font-extrabold uppercase tracking-[0.12em] text-dim mb-3">Upcoming</h3><ul className="space-y-3">{upcoming.map(card)}</ul></div>}
      {past.length > 0 && <div><h3 className="text-sm font-extrabold uppercase tracking-[0.12em] text-dim mb-3">Past</h3><ul className="space-y-3">{past.map(card)}</ul></div>}
    </div>
  );
}
