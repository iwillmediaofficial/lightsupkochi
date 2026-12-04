import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError, atLeast, type Me } from '../../../lib/supabase';
import { fmtWhen, fmtDuration, toLocalInput } from '../../../lib/cart';
import { STATUS } from '../../account/MyBookings';
import IdViewer from '../IdViewer';
import ExtendBooking from '../../account/ExtendBooking';
import { Loading, ErrorBox, Modal, useToast, inr, fmtDateTime } from '../ui';

type Unit = { id: string; unit: { id: string; asset_tag: string; serial_no: string | null; condition: string } };
type Item = {
  id: string; qty: number; start_at: string; due_at: string; returned_at: string | null; status: string; parent_item_id: string | null;
  line_total: number; day_rate: number; hourly_rate: number; product_id: string | null;
  product: { name: string } | null; kit: { name: string } | null; booking_item_units: (Unit & { released: boolean })[];
};
type Booking = {
  id: string; ref: string; status: string; source: string; pickup_at: string; return_at: string; subtotal: number; discount_total: number;
  total: number; deposit_total: number; customer_note: string | null; decision_reason: string | null; created_at: string;
  customer: { id: string; full_name: string | null; phone: string | null; email: string | null; id_status: string; is_blacklisted: boolean; blacklist_reason: string | null; is_walkin: boolean; address_line: string | null; city: string | null };
  booking_items: Item[];
  charges: { id: string; type: string; description: string | null; amount: number; waived: boolean; waive_reason: string | null }[];
  deposits: { id: string; amount: number; mode: string; deduction_amount: number; deduction_reason: string | null; refunded_amount: number | null; refunded_at: string | null }[];
  offline_payments: { id: string; amount: number; mode: string; received_at: string; notes: string | null }[];
  rental_slips: { id: string; kind: string; version: number; created_at: string }[];
  booking_events: { id: number; event: string; data: Record<string, unknown>; created_at: string; created_by: string | null }[];
  extension_requests: { id: string; status: string; extra_amount: number; customer_note: string | null; decision_reason: string | null; created_at: string;
    extension_items: { id: string; booking_item_id: string; current_due_at: string; requested_due_at: string; approved_due_at: string | null }[] }[];
};
const MODES = ['cash', 'upi', 'card', 'bank', 'other'];

export function useBooking(id: string) {
  return useQuery({
    queryKey: ['booking', id],
    queryFn: async () => {
      const { data, error } = await supabase().from('bookings').select(`
        id, ref, status, source, pickup_at, return_at, subtotal, discount_total, total, deposit_total, customer_note, decision_reason, created_at,
        customer:profiles!bookings_customer_id_fkey(id, full_name, phone, email, id_status, is_blacklisted, blacklist_reason, is_walkin, address_line, city),
        booking_items(id, qty, start_at, due_at, returned_at, status, parent_item_id, line_total, day_rate, hourly_rate, product_id,
          product:products(name), kit:kits(name), booking_item_units(id, released, unit:product_units(id, asset_tag, serial_no, condition))),
        charges(id, type, description, amount, waived, waive_reason),
        deposits(id, amount, mode, deduction_amount, deduction_reason, refunded_amount, refunded_at),
        offline_payments(id, amount, mode, received_at, notes),
        rental_slips(id, kind, version, created_at),
        booking_events(id, event, data, created_at, created_by),
        extension_requests(id, status, extra_amount, customer_note, decision_reason, created_at, extension_items(id, booking_item_id, current_due_at, requested_due_at, approved_due_at))`).eq('id', id).order('created_at', { referencedTable: 'booking_items' }).single();
      if (error) throw error;
      return data as unknown as Booking;
    },
  });
}

export function money(b: Booking) {
  const charges = b.charges.filter((c) => !c.waived).reduce((s, c) => s + Number(c.amount), 0);
  const paid = b.offline_payments.reduce((s, p) => s + Number(p.amount), 0);
  const deducted = b.deposits.reduce((s, d) => s + Number(d.deduction_amount || 0), 0);
  const heldDeposit = b.deposits.filter((d) => !d.refunded_at).reduce((s, d) => s + Number(d.amount), 0);
  return { charges, paid, deducted, balance: Math.round((charges - paid - deducted) * 100) / 100, heldDeposit };
}

// Open in the same tab: new tabs/pop-ups are often blocked (in-app browsers, after async saves).
// The slip page has a Back button that returns here.
const slipUrl = (id: string) => `/slip?id=${id}`;
function openSlip(id: string) {
  location.href = slipUrl(id);
}

export default function BookingDetail({ id, me }: { id: string; me: Me }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useBooking(id);
  const [modal, setModal] = useState<null | 'reject' | 'cancel' | 'pickup' | 'return' | 'payment' | 'extend'>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['booking', id] }); qc.invalidateQueries({ queryKey: ['bookings'] }); qc.invalidateQueries({ queryKey: ['dashboard-stats'] }); };

  const approve = useMutation({
    mutationFn: async (verify: boolean) => {
      const { error } = await supabase().rpc('approve_booking', { p_booking: id, p_verify_id: verify });
      if (error) throw error;
    },
    onSuccess: () => { toast('Booking confirmed, units reserved'); refresh(); },
    onError: (e) => toast(friendlyError(e).replace(/^[A-Z_]+:\s*/, ''), false),
  });

  const waive = useMutation({
    mutationFn: async ({ charge, waived }: { charge: string; waived: boolean }) => {
      const reason = waived ? prompt('Reason for waiving this charge?') : null;
      if (waived && !reason) throw new Error('Cancelled');
      const { error } = await supabase().rpc('waive_charge', { p_charge: charge, p_waive: waived, p_reason: reason });
      if (error) throw error;
    },
    onSuccess: () => { toast('Charge updated'); refresh(); },
    onError: (e) => (e as Error).message !== 'Cancelled' && toast(friendlyError(e), false),
  });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const b = q.data!;
  const s = STATUS[b.status] ?? { label: b.status, cls: 'badge-dim' };
  const top = b.booking_items.filter((i) => !i.parent_item_id);
  const kids = (i: Item) => b.booking_items.filter((c) => c.parent_item_id === i.id);
  const m = money(b);
  const overdue = b.status === 'active' && top.some((i) => i.status === 'out' && new Date(i.due_at) < new Date());
  const phone = b.customer.phone?.replace(/\D/g, '').slice(-10);
  const wa = (text: string) => `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;

  return (
    <>
      <a href="#/bookings" className="text-sm text-dim hover:text-ink">← All bookings</a>
      <div className="mt-2 mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold font-mono">{b.ref}</h1>
          <div className="mt-2 flex flex-wrap gap-2 items-center">
            <span className={s.cls}>{s.label}</span>
            {overdue && <span className="badge-bad">Overdue</span>}
            <span className="badge-dim">{b.source === 'walk_in' ? 'Walk-in' : 'Online'}</span>
            <span className="text-xs text-dim">Created {fmtDateTime(b.created_at)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {b.status === 'pending' && (
            b.customer.id_status === 'verified'
              ? <button className="btn-primary" disabled={approve.isPending} onClick={() => approve.mutate(false)}>✓ Approve</button>
              : <button className="btn-primary" disabled={approve.isPending || b.customer.id_status !== 'pending'} onClick={() => confirm('Have you checked the ID photos? This verifies the ID and approves the booking.') && approve.mutate(true)}>✓ Verify ID & approve</button>
          )}
          {b.status === 'pending' && <button className="btn-outline" onClick={() => setModal('reject')}>Reject</button>}
          {b.status === 'approved' && <button className="btn-primary" onClick={() => setModal('pickup')}>Hand over (pickup)</button>}
          {b.status === 'active' && <button className="btn-primary" onClick={() => setModal('return')}>Receive return</button>}
          {['active', 'completed'].includes(b.status) && <button className="btn-outline" onClick={() => setModal('payment')}>Record payment</button>}
          {['approved', 'active'].includes(b.status) && <button className="btn-outline" onClick={() => setModal('extend')}>Extend…</button>}
          {['pending', 'approved'].includes(b.status) && <button className="btn-ghost text-bad" onClick={() => setModal('cancel')}>Cancel…</button>}
        </div>
      </div>

      {b.customer.is_blacklisted && <p className="mb-4 rounded-xl bg-bad/10 text-bad px-4 py-3 text-sm font-semibold">⚠ Blacklisted customer: {b.customer.blacklist_reason}</p>}
      {b.status === 'pending' && b.customer.id_status === 'none' && <p className="mb-4 rounded-xl bg-warn/10 text-warn px-4 py-3 text-sm">This customer has no ID on file. Ask them to upload it, or capture it at pickup through Walk-in.</p>}
      {b.decision_reason && <p className="mb-4 rounded-xl bg-soft px-4 py-3 text-sm">Reason: {b.decision_reason}</p>}
      {b.extension_requests.filter((r) => r.status === 'pending').map((r) => (
        <PendingExtension key={r.id} r={r} items={b.booking_items} onDone={refresh} />
      ))}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px] items-start">
        <div className="space-y-6">
          {/* items */}
          <section className="card overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span>Pickup <b>{fmtWhen(b.pickup_at)}</b></span>
              <span>Return <b>{fmtWhen(b.return_at)}</b></span>
              <span className="text-dim">{fmtDuration(Math.ceil((new Date(b.return_at).getTime() - new Date(b.pickup_at).getTime()) / 3600_000))}</span>
            </div>
            <ul className="divide-y divide-line">
              {top.map((i) => {
                const units = (it: Item) => it.booking_item_units.filter((u) => !u.released).map((u) => u.unit);
                const late = i.status === 'out' && new Date(i.due_at) < new Date();
                return (
                  <li key={i.id} className="p-5">
                    <div className="flex justify-between gap-4">
                      <div>
                        <p className="font-bold">{i.kit ? `Kit: ${i.kit.name}` : i.product?.name} {i.qty > 1 && `×${i.qty}`}</p>
                        <p className="text-xs text-dim mt-0.5">Due {fmtWhen(i.due_at)}{i.returned_at && ` · returned ${fmtWhen(i.returned_at)}`}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold">{inr(i.line_total)}</p>
                        <span className={i.status === 'out' ? (late ? 'badge-bad' : 'badge-brand') : i.status === 'returned' ? 'badge-ok' : 'badge-dim'}>{late ? 'late' : i.status}</span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {(i.kit ? kids(i) : [i]).flatMap((it) => units(it).map((u) => (
                        <span key={u.id} className="badge-dim font-mono" title={`${it.product?.name} · condition ${u.condition}`}>
                          {i.kit && <span className="font-sans mr-1">{it.product?.name}:</span>}{u.asset_tag}{u.serial_no && ` · ${u.serial_no}`}
                        </span>
                      )))}
                      {i.kit && kids(i).every((k) => units(k).length === 0) && <span className="text-xs text-dim">{kids(i).map((k) => `${k.product?.name} ×${k.qty}`).join(', ')}</span>}
                      {!i.kit && units(i).length === 0 && b.status === 'pending' && <span className="text-xs text-dim">Units are reserved on approval</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {b.customer_note && <p className="card p-4 text-sm"><b>Customer note:</b> {b.customer_note}</p>}

          {/* money */}
          <section className="card p-5">
            <h2 className="font-bold mb-3">Money</h2>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {b.charges.map((c) => (
                  <tr key={c.id} className={c.waived ? 'text-dim line-through' : ''}>
                    <td className="py-2 capitalize">{c.type}</td>
                    <td className="py-2 text-dim">{c.description}{c.waived && c.waive_reason && <span className="no-underline"> (waived: {c.waive_reason})</span>}</td>
                    <td className="py-2 text-right font-semibold">{inr(c.amount)}</td>
                    <td className="py-2 text-right w-20">
                      {atLeast(me.role, 'manager') && ['late', 'damage', 'penalty'].includes(c.type) && (
                        <button className="text-xs font-bold text-dim hover:text-ink" onClick={() => waive.mutate({ charge: c.id, waived: !c.waived })}>{c.waived ? 'Restore' : 'Waive'}</button>
                      )}
                    </td>
                  </tr>
                ))}
                {b.offline_payments.map((p) => (
                  <tr key={p.id} className="text-ok"><td className="py-2">Paid</td><td className="py-2 uppercase text-xs">{p.mode} · {fmtDateTime(p.received_at)}</td><td className="py-2 text-right font-semibold">− {inr(p.amount)}</td><td /></tr>
                ))}
                {b.deposits.filter((d) => Number(d.deduction_amount) > 0).map((d) => (
                  <tr key={d.id} className="text-ok"><td className="py-2">Deposit used</td><td className="py-2 text-xs">{d.deduction_reason}</td><td className="py-2 text-right font-semibold">− {inr(d.deduction_amount)}</td><td /></tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-ink"><td className="pt-3 font-bold" colSpan={2}>{m.balance > 0 ? 'Balance due' : m.balance < 0 ? 'Overpaid' : 'Settled'}</td><td className="pt-3 text-right font-display text-2xl font-bold">{inr(Math.abs(m.balance))}</td><td /></tr>
              </tfoot>
            </table>
            {b.deposits.map((d) => (
              <p key={d.id} className="mt-3 text-sm rounded-lg bg-soft px-3 py-2">
                🔒 Deposit {inr(d.amount)} ({d.mode}){d.refunded_at ? ` · refunded ${inr(d.refunded_amount ?? 0)} on ${fmtDateTime(d.refunded_at)}` : ' · held'}
              </p>
            ))}
            {b.deposits.length === 0 && b.deposit_total > 0 && b.status !== 'pending' && <p className="mt-3 text-xs text-dim">Expected deposit: {inr(b.deposit_total)} (collect at pickup)</p>}
          </section>

          {/* history */}
          <section className="card p-5">
            <h2 className="font-bold mb-3">History</h2>
            <ol className="space-y-2 text-sm">
              {[...b.booking_events].sort((a, c) => a.id - c.id).map((e) => (
                <li key={e.id} className="flex gap-3"><span className="text-dim w-40 shrink-0">{fmtDateTime(e.created_at)}</span><span className="capitalize font-semibold">{e.event.replace('_', ' ')}</span>
                  {typeof e.data?.reason === 'string' && <span className="text-dim">· {e.data.reason}</span>}</li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="space-y-6 xl:sticky xl:top-6">
          <section className="card p-5 space-y-3">
            <div className="flex justify-between items-start">
              <div>
                <p className="label">Customer</p>
                <a href={`#/customers/${b.customer.id}`} className="font-bold text-lg hover:underline">{b.customer.full_name}</a>
                {b.customer.is_walkin && <span className="badge-dim ml-2">walk-in</span>}
                <p className="text-sm">{b.customer.phone}{b.customer.email && ` · ${b.customer.email}`}</p>
                {b.customer.address_line && <p className="text-xs text-dim">{b.customer.address_line}, {b.customer.city}</p>}
              </div>
            </div>
            <IdViewer customerId={b.customer.id} me={me} />
            {phone && (
              <div className="flex flex-wrap gap-2 pt-2">
                <a className="btn-outline btn-sm" href={`tel:+91${phone}`}>Call</a>
                <a className="btn-outline btn-sm" target="_blank" rel="noopener" href={wa(
                  b.status === 'approved' ? `Hi ${b.customer.full_name}, your booking ${b.ref} at Lights Up Kochi is confirmed. Pickup ${fmtWhen(b.pickup_at)} at our Vyttila shop.`
                    : b.status === 'active' ? `Hi ${b.customer.full_name}, a reminder that the gear from booking ${b.ref} is due back ${fmtWhen(b.return_at)}. Thank you!`
                      : `Hi ${b.customer.full_name}, this is Lights Up Kochi about your booking ${b.ref}.`)}>WhatsApp</a>
              </div>
            )}
          </section>

          <section className="card p-5">
            <h2 className="font-bold mb-3">Rental slips</h2>
            {b.rental_slips.length === 0 ? <p className="text-sm text-dim">The pickup slip is created when the gear is handed over.</p> : (
              <ul className="space-y-2">
                {[...b.rental_slips].sort((a, c) => a.created_at.localeCompare(c.created_at)).map((sl) => (
                  <li key={sl.id} className="flex justify-between items-center text-sm">
                    <span className="capitalize">{sl.kind} slip v{sl.version}<span className="block text-xs text-dim">{fmtDateTime(sl.created_at)}</span></span>
                    <a className="btn-outline btn-sm" href={slipUrl(sl.id)}>Open / print</a>
                  </li>
                ))}
              </ul>
            )}
            {['approved', 'active', 'completed'].includes(b.status) && (
              <button className="btn-ghost btn-sm mt-3" onClick={async () => {
                const { data, error } = await supabase().rpc('create_slip', { p_booking: b.id, p_kind: b.status === 'completed' ? 'return' : 'pickup' });
                if (error) return toast(friendlyError(error), false);
                refresh(); openSlip(data as string);
              }}>+ New slip with current details</button>
            )}
          </section>
        </aside>
      </div>

      {modal === 'reject' && <ReasonModal title={`Reject ${b.ref}`} label="Reason (the customer sees this)" cta="Reject booking" onClose={() => setModal(null)}
        onSubmit={async (reason) => { const { error } = await supabase().rpc('reject_booking', { p_booking: b.id, p_reason: reason }); if (error) throw error; toast('Booking rejected'); refresh(); }} />}
      {modal === 'cancel' && <ReasonModal title={`Cancel ${b.ref}`} label="Reason" cta="Cancel booking" noShow onClose={() => setModal(null)}
        onSubmit={async (reason, noShow) => { const { error } = await supabase().rpc('staff_cancel_booking', { p_booking: b.id, p_reason: reason, p_no_show: noShow }); if (error) throw error; toast('Booking cancelled, units released'); refresh(); }} />}
      {modal === 'pickup' && <PickupModal b={b} onClose={() => setModal(null)} onDone={(slip) => { setModal(null); refresh(); openSlip(slip); }} />}
      {modal === 'return' && <ReturnModal b={b} me={me} onClose={() => setModal(null)} onDone={(slip) => { setModal(null); refresh(); openSlip(slip); }} />}
      {modal === 'extend' && (
        <Modal title={`Extend ${b.ref}`} onClose={() => setModal(null)} wide>
          <ExtendBooking staff bookingId={b.id}
            items={top.map((i) => ({ id: i.id, name: i.kit?.name ?? i.product?.name ?? '', qty: i.qty, due_at: i.due_at, status: i.status }))}
            onDone={() => { setModal(null); toast('Extended. Extension slip created.'); refresh(); }} onCancel={() => setModal(null)} />
        </Modal>
      )}
      {modal === 'payment' && <PaymentModal b={b} balance={m.balance} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />}
    </>
  );
}

/* -------------------------------------------------------------- modals */

function ReasonModal({ title, label, cta, onClose, onSubmit, noShow }: { title: string; label: string; cta: string; noShow?: boolean; onClose: () => void; onSubmit: (r: string, noShow: boolean) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [ns, setNs] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <Modal title={title} onClose={onClose}>
      <label className="label" htmlFor="reason">{label}</label>
      <textarea id="reason" className="input min-h-24" value={reason} onChange={(e) => setReason(e.target.value)} />
      {noShow && <label className="mt-3 flex gap-2 text-sm"><input type="checkbox" checked={ns} onChange={(e) => setNs(e.target.checked)} /> Customer did not turn up (no-show)</label>}
      <button className="btn-danger w-full mt-4" disabled={!reason.trim() || busy} onClick={async () => {
        setBusy(true);
        try { await onSubmit(reason.trim(), ns); onClose(); } catch (e) { toast(friendlyError(e), false); } finally { setBusy(false); }
      }}>{cta}</button>
    </Modal>
  );
}

function PickupModal({ b, onClose, onDone }: { b: Booking; onClose: () => void; onDone: (slip: string) => void }) {
  const toast = useToast();
  const lines = b.booking_items.filter((i) => i.product_id && i.status === 'reserved');
  const productIds = [...new Set(lines.map((l) => l.product_id!))];
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [deposit, setDeposit] = useState(String(b.deposit_total || 0));
  const [depMode, setDepMode] = useState('cash');
  const [paid, setPaid] = useState(String(b.total));
  const [paidMode, setPaidMode] = useState('cash');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const spare = useQuery({
    queryKey: ['spare-units', productIds.join()],
    queryFn: async () => {
      const { data } = await supabase().from('product_units').select('id, asset_tag, serial_no, product_id').in('product_id', productIds).eq('status', 'available').order('asset_tag');
      return data ?? [];
    },
  });

  async function submit() {
    setBusy(true);
    try {
      const { data, error } = await supabase().rpc('mark_pickup', {
        p_booking: b.id, p_swaps: Object.entries(swaps).filter(([, v]) => v).map(([item_unit_id, unit_id]) => ({ item_unit_id, unit_id })),
        p_deposit: Number(deposit) || 0, p_deposit_mode: depMode, p_paid: Number(paid) || 0, p_paid_mode: paidMode, p_note: note || null,
      });
      if (error) throw error;
      toast('Handed over. Slip ready to print.');
      onDone(data as string);
    } catch (e) { toast(friendlyError(e).replace(/^[A-Z_]+:\s*/, ''), false); } finally { setBusy(false); }
  }

  return (
    <Modal title={`Hand over ${b.ref}`} onClose={onClose} wide>
      <div className="space-y-5 text-sm">
        <div>
          <p className="label">Check each unit (swap if you hand over a different one)</p>
          <ul className="card divide-y divide-line">
            {lines.flatMap((l) => l.booking_item_units.filter((u) => !u.released).map((u) => (
              <li key={u.id} className="p-3 flex flex-wrap items-center gap-3">
                <span className="flex-1 min-w-[160px] font-semibold">{l.product?.name}</span>
                <select className="input h-9 w-auto text-sm font-mono" value={swaps[u.id] ?? ''} onChange={(e) => setSwaps((s) => ({ ...s, [u.id]: e.target.value }))} aria-label={`Unit for ${l.product?.name}`}>
                  <option value="">{u.unit.asset_tag}{u.unit.serial_no ? ` · ${u.unit.serial_no}` : ''} (assigned)</option>
                  {spare.data?.filter((x) => x.product_id === l.product_id && x.id !== u.unit.id).map((x) => <option key={x.id} value={x.id}>{x.asset_tag}{x.serial_no ? ` · ${x.serial_no}` : ''}</option>)}
                </select>
              </li>
            )))}
          </ul>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="card p-4 space-y-2">
            <p className="font-bold">Deposit collected</p>
            <div className="flex gap-2"><input className="input" type="number" min={0} value={deposit} onChange={(e) => setDeposit(e.target.value)} aria-label="Deposit amount" />
              <select className="input w-28" value={depMode} onChange={(e) => setDepMode(e.target.value)} aria-label="Deposit mode">{MODES.map((x) => <option key={x}>{x}</option>)}</select></div>
            <p className="text-xs text-dim">Expected {inr(b.deposit_total)}. Enter 0 if none.</p>
          </div>
          <div className="card p-4 space-y-2">
            <p className="font-bold">Rent paid now</p>
            <div className="flex gap-2"><input className="input" type="number" min={0} value={paid} onChange={(e) => setPaid(e.target.value)} aria-label="Amount paid" />
              <select className="input w-28" value={paidMode} onChange={(e) => setPaidMode(e.target.value)} aria-label="Payment mode">{MODES.map((x) => <option key={x}>{x}</option>)}</select></div>
            <p className="text-xs text-dim">Booking total {inr(b.total)}. Enter 0 if paying at return.</p>
          </div>
        </div>
        <div><label className="label" htmlFor="pk-note">Condition notes (optional)</label><input id="pk-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. 2 batteries, charger, 64GB card included" /></div>
        <button className="btn-primary w-full h-12" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Confirm hand-over & create slip'}</button>
      </div>
    </Modal>
  );
}

function ReturnModal({ b, me, onClose, onDone }: { b: Booking; me: Me; onClose: () => void; onDone: (slip: string) => void }) {
  const toast = useToast();
  const out = b.booking_items.filter((i) => !i.parent_item_id && i.status === 'out');
  const [at, setAt] = useState(toLocalInput(new Date()));
  const [rows, setRows] = useState(() => Object.fromEntries(out.map((i) => [i.id, { on: true, condition: 'good', notes: '', damage: '' }])));
  const [waive, setWaive] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const dep = b.deposits.find((d) => !d.refunded_at);
  const [deduction, setDeduction] = useState('0');
  const [deductionReason, setDeductionReason] = useState('');
  const [refundMode, setRefundMode] = useState(dep?.mode ?? 'cash');
  const [paidMode, setPaidMode] = useState('cash');
  const [busy, setBusy] = useState(false);

  const preview = useQuery({
    queryKey: ['return-preview', b.id, at],
    queryFn: async () => {
      const { data, error } = await supabase().rpc('return_preview', { p_booking: b.id, p_at: new Date(at).toISOString() });
      if (error) throw error;
      return Object.fromEntries((data as { item: string; late: { hours: number; amount: number } }[]).map((x) => [x.item, x.late]));
    },
  });

  const chosen = out.filter((i) => rows[i.id].on);
  const allOut = chosen.length === out.length;
  const late = chosen.reduce((s, i) => s + Number(preview.data?.[i.id]?.amount ?? 0), 0);
  const damage = chosen.reduce((s, i) => s + (Number(rows[i.id].damage) || 0), 0);
  const m = money(b);
  const balanceAfter = m.balance + (waive ? 0 : late) + damage - (Number(deduction) || 0);
  // keep "amount collected" in sync with the balance until staff type their own figure
  const [paid, setPaid] = useState('');
  const [paidTouched, setPaidTouched] = useState(false);
  useEffect(() => { if (!paidTouched) setPaid(String(Math.max(0, Math.round(balanceAfter)))); }, [balanceAfter, paidTouched]);
  const refund = dep && allOut ? Math.max(0, Number(dep.amount) - (Number(deduction) || 0)) : null;
  // why "Complete return" can't be pressed yet, listed under the button
  const dedAmount = Number(deduction) || 0;
  const dedNeedsReason = dedAmount > 0 && !deductionReason.trim();
  const blockers = [
    !chosen.length && 'Tick at least one item that came back.',
    waive && !waiveReason.trim() && 'Add a reason for waiving the late fee.',
    dep && allOut && dedNeedsReason && `Add a reason for keeping ${inr(dedAmount)} of the deposit, or set it to 0.`,
    dep && allOut && dedAmount > Number(dep.amount) && `You can keep at most ${inr(dep.amount)}, the whole deposit.`,
  ].filter(Boolean) as string[];
  const set = (id: string, k: string, v: unknown) => setRows((r) => ({ ...r, [id]: { ...r[id], [k]: v } }));

  async function submit() {
    if (!chosen.length) return toast('Select at least one item', false);
    setBusy(true);
    try {
      const { data, error } = await supabase().rpc('mark_return', {
        p_booking: b.id,
        p_items: chosen.map((i) => ({ item: i.id, condition: rows[i.id].condition, notes: rows[i.id].notes || null, damage: Number(rows[i.id].damage) || 0 })),
        p_at: new Date(at).toISOString(), p_waive_late: waive, p_waive_reason: waive ? waiveReason : null,
        p_refund: refund, p_refund_mode: refundMode, p_deduction: Number(deduction) || 0, p_deduction_reason: deductionReason || null,
        p_paid: Number(paid) || 0, p_paid_mode: paidMode,
      });
      if (error) throw error;
      toast(allOut ? 'Return complete. Slip ready.' : 'Items returned. Slip ready.');
      onDone(data as string);
    } catch (e) { toast(friendlyError(e), false); } finally { setBusy(false); }
  }

  return (
    <Modal title={`Receive return · ${b.ref}`} onClose={onClose} wide>
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div><label className="label" htmlFor="rt-at">Returned at</label><input id="rt-at" className="input w-auto" type="datetime-local" value={at} max={toLocalInput(new Date())} onChange={(e) => e.target.value && setAt(e.target.value)} /></div>
          <p className="text-xs text-dim pb-3">Late time is charged hourly with the same rates.</p>
        </div>
        <ul className="card divide-y divide-line">
          {out.map((i) => {
            const r = rows[i.id];
            const lf = preview.data?.[i.id];
            return (
              <li key={i.id} className="p-3 space-y-2">
                <label className="flex items-center gap-3 font-semibold">
                  <input type="checkbox" className="size-4" checked={r.on} onChange={(e) => set(i.id, 'on', e.target.checked)} />
                  <span className="flex-1">{i.kit ? `Kit: ${i.kit.name}` : i.product?.name} {i.qty > 1 && `×${i.qty}`}</span>
                  {lf && Number(lf.amount) > 0 ? <span className="badge-bad">{lf.hours} h late · {inr(lf.amount)}</span> : <span className="badge-ok">on time</span>}
                </label>
                {r.on && (
                  <div className="grid gap-2 sm:grid-cols-[140px_1fr_120px] pl-7">
                    <select className="input h-9" value={r.condition} onChange={(e) => set(i.id, 'condition', e.target.value)} aria-label="Condition">
                      {['excellent', 'good', 'fair', 'damaged'].map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <input className="input h-9" placeholder="Notes (scratches, missing parts…)" value={r.notes} onChange={(e) => set(i.id, 'notes', e.target.value)} aria-label="Notes" />
                    <input className="input h-9" type="number" min={0} placeholder="Damage ₹" value={r.damage} onChange={(e) => set(i.id, 'damage', e.target.value)} aria-label="Damage charge" />
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {late > 0 && atLeast(me.role, 'manager') && (
          <div className="card p-4 space-y-2">
            <label className="flex gap-2 font-semibold"><input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> Waive late fee ({inr(late)})</label>
            {waive && <input className="input" placeholder="Reason (saved in audit log)" value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} />}
          </div>
        )}

        {dep && allOut && (
          <div className="card p-4 space-y-2">
            <p className="font-bold">Deposit {inr(dep.amount)} ({dep.mode})</p>
            <div className="grid gap-2 sm:grid-cols-[140px_1fr]">
              <div>
                <label className="label" htmlFor="rt-ded">Keep from deposit ₹</label>
                <input id="rt-ded" className="input" type="number" min={0} max={dep.amount} value={deduction} onChange={(e) => setDeduction(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="rt-ded-why">Reason {dedNeedsReason ? <span className="text-bad">(required)</span> : <span className="font-normal normal-case tracking-normal">(only if keeping money)</span>}</label>
                <input id="rt-ded-why" className={`input ${dedNeedsReason ? 'border-bad' : ''}`} placeholder="e.g. Adjusted against late fee" value={deductionReason} onChange={(e) => setDeductionReason(e.target.value)} aria-invalid={dedNeedsReason || undefined} />
              </div>
            </div>
            <p className="text-xs text-dim">0 returns the full deposit. Any amount here is kept and taken off the balance.</p>
            <div className="flex items-center gap-2"><span>Refund <b>{inr(refund ?? 0)}</b> by</span>
              <select className="input h-9 w-28" value={refundMode} onChange={(e) => setRefundMode(e.target.value)} aria-label="Refund mode">{MODES.map((x) => <option key={x}>{x}</option>)}</select></div>
          </div>
        )}

        <div className="card p-4 space-y-2">
          <p className="font-bold">Balance to collect: {inr(Math.max(0, balanceAfter))}</p>
          <div className="flex gap-2"><input className="input" type="number" min={0} value={paid} onChange={(e) => { setPaidTouched(true); setPaid(e.target.value); }} aria-label="Amount collected" />
            <select className="input w-28" value={paidMode} onChange={(e) => setPaidMode(e.target.value)} aria-label="Payment mode">{MODES.map((x) => <option key={x}>{x}</option>)}</select></div>
        </div>

        <button className="btn-primary w-full h-12" disabled={busy || blockers.length > 0} onClick={submit} aria-describedby={blockers.length ? 'rt-blockers' : undefined}>
          {busy ? 'Saving…' : allOut ? 'Complete return & create slip' : `Return ${chosen.length} item(s) & create slip`}
        </button>
        {blockers.length > 0 && (
          <ul id="rt-blockers" className="-mt-2 text-xs text-bad space-y-0.5 text-center">
            {blockers.map((x) => <li key={x}>{x}</li>)}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function PaymentModal({ b, balance, onClose, onDone }: { b: Booking; balance: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [amount, setAmount] = useState(String(Math.max(0, Math.round(balance))));
  const [mode, setMode] = useState('upi');
  const [ref, setRef] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase().rpc('record_payment', { p_booking: b.id, p_amount: Number(amount), p_mode: mode, p_reference: ref || null });
      if (error) throw error;
    },
    onSuccess: () => { toast('Payment recorded'); onDone(); },
    onError: (e) => toast(friendlyError(e), false),
  });
  return (
    <Modal title={`Record payment · ${b.ref}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm">Balance due: <b>{inr(balance)}</b></p>
        <div className="flex gap-2"><input className="input" type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
          <select className="input w-28" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Mode">{MODES.map((x) => <option key={x}>{x}</option>)}</select></div>
        <input className="input" placeholder="UPI / transaction reference (optional)" value={ref} onChange={(e) => setRef(e.target.value)} />
        <button className="btn-primary w-full" disabled={!(Number(amount) > 0) || save.isPending} onClick={() => save.mutate()}>Save payment</button>
      </div>
    </Modal>
  );
}


function PendingExtension({ r, items, onDone }: { r: Booking['extension_requests'][number]; items: Item[]; onDone: () => void }) {
  const toast = useToast();
  const [times, setTimes] = useState<Record<string, { on: boolean; until: string }>>(() =>
    Object.fromEntries(r.extension_items.map((x) => [x.booking_item_id, { on: true, until: toLocalInput(new Date(x.requested_due_at)) }])));
  const [busy, setBusy] = useState(false);
  const name = (id: string) => { const i = items.find((x) => x.id === id); return i?.kit?.name ?? i?.product?.name ?? 'Item'; };
  const changed = r.extension_items.some((x) => !times[x.booking_item_id].on || new Date(times[x.booking_item_id].until).getTime() !== new Date(x.requested_due_at).getTime());

  async function decide(approve: boolean) {
    let reason: string | null = null;
    if (!approve) { reason = prompt("Why can't you extend? The customer sees this."); if (!reason) return; }
    setBusy(true);
    const p_items = approve && changed
      ? r.extension_items.filter((x) => times[x.booking_item_id].on).map((x) => ({ item: x.booking_item_id, until: new Date(times[x.booking_item_id].until).toISOString() }))
      : null;
    const { error } = await supabase().rpc('decide_extension', { p_request: r.id, p_approve: approve, p_items, p_reason: reason });
    setBusy(false);
    if (error) return toast(friendlyError(error).replace(/^[A-Z_]+:\s*/, ''), false);
    toast(approve ? 'Extension approved. Slip updated.' : 'Extension rejected');
    onDone();
  }

  return (
    <section className="mb-6 card border-warn/60 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-bold text-warn">⏳ Extension requested · extra {inr(r.extra_amount)}</p>
          <p className="text-xs text-dim">{fmtDateTime(r.created_at)}{r.customer_note && ` · “${r.customer_note}”`}</p>
        </div>
        <div className="flex gap-2">
          <button className="btn-primary btn-sm" disabled={busy} onClick={() => decide(true)}>{changed ? 'Approve with changes' : 'Approve'}</button>
          <button className="btn-ghost btn-sm text-bad" disabled={busy} onClick={() => decide(false)}>Reject</button>
        </div>
      </div>
      <ul className="mt-3 space-y-2 text-sm">
        {r.extension_items.map((x) => {
          const t = times[x.booking_item_id];
          return (
            <li key={x.id} className="flex flex-wrap items-center gap-3">
              <input type="checkbox" className="size-4" checked={t.on} onChange={(e) => setTimes((s) => ({ ...s, [x.booking_item_id]: { ...t, on: e.target.checked } }))} aria-label={`Approve ${name(x.booking_item_id)}`} />
              <span className="font-semibold min-w-[160px]">{name(x.booking_item_id)}</span>
              <span className="text-dim">{fmtWhen(x.current_due_at)} →</span>
              <input type="datetime-local" className="input h-9 w-auto" value={t.until} disabled={!t.on}
                onChange={(e) => e.target.value && setTimes((s) => ({ ...s, [x.booking_item_id]: { ...t, until: e.target.value } }))} aria-label="Approved return time" />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
