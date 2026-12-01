import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase, type Me } from '../../../lib/supabase';
import BookingDetail from './BookingDetail';
import { fmtWhen, fmtDuration } from '../../../lib/cart';
import { STATUS } from '../../account/MyBookings';
import { PageHeader, Loading, ErrorBox, Empty, inr } from '../ui';

type Row = {
  id: string; ref: string; status: string; source: string; pickup_at: string; return_at: string; total: number; deposit_total: number;
  subtotal: number; discount_total: number; customer_note: string | null; created_at: string;
  customer: { id: string; full_name: string | null; phone: string | null; email: string; id_status: string; is_blacklisted: boolean } | null;
  booking_items: { id: string; qty: number; line_total: number; parent_item_id: string | null; product: { name: string } | null; kit: { name: string } | null }[];
};
const PAGE = 25;
const FILTERS = [
  { v: 'pending', label: 'Waiting for approval' }, { v: 'approved', label: 'Confirmed' }, { v: 'active', label: 'Out now' },
  { v: '', label: 'All' }, { v: 'completed', label: 'Completed' }, { v: 'cancelled', label: 'Cancelled' }, { v: 'rejected', label: 'Rejected' },
];
const ID_BADGE: Record<string, string> = { verified: 'badge-ok', pending: 'badge-warn', rejected: 'badge-bad', none: 'badge-dim' };

export default function Bookings({ me, sub }: { me: Me; sub: string }) {
  if (sub) return <BookingDetail id={sub} me={me} />;
  return <BookingList />;
}

function BookingList() {
  const [status, setStatus] = useState('pending');
  const [q, setQ] = useState('');
  const [deb, setDeb] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setDeb(q.trim()); setPage(0); }, 250); return () => clearTimeout(t); }, [q]);

  const list = useQuery({
    queryKey: ['bookings', status, deb, page],
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    queryFn: async () => {
      let req = supabase().from('bookings')
        .select('id, ref, status, source, pickup_at, return_at, total, deposit_total, subtotal, discount_total, customer_note, created_at, customer:profiles!bookings_customer_id_fkey(id, full_name, phone, email, id_status, is_blacklisted), booking_items(id, qty, line_total, parent_item_id, product:products(name), kit:kits(name))', { count: 'exact' })
        .order(status === 'pending' || status === 'approved' ? 'pickup_at' : 'created_at', { ascending: status === 'pending' || status === 'approved' })
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (status) req = req.eq('status', status);
      if (deb) req = req.ilike('ref', `%${deb.replace(/[%,()]/g, '')}%`);
      const { data, error, count } = await req;
      if (error) throw error;
      return { rows: data as unknown as Row[], count: count ?? 0 };
    },
  });
  const pages = Math.max(1, Math.ceil((list.data?.count ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Bookings" sub="Click a booking to approve, hand over, receive the return and print slips."
        actions={<a href="#/walk-in" className="btn-primary">+ Walk-in booking</a>} />
      <div className="flex flex-wrap gap-2 mb-4">
        {FILTERS.map((f) => (
          <button key={f.v} className={`rounded-full px-4 h-9 text-sm font-bold border ${status === f.v ? 'bg-ink text-bg border-ink' : 'border-line bg-surface'}`} onClick={() => { setStatus(f.v); setPage(0); }}>{f.label}</button>
        ))}
        <input className="input h-9 w-56 ml-auto" type="search" placeholder="Search ref, e.g. 00012" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search booking reference" />
      </div>

      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data!.rows.length ? <Empty>No bookings here.</Empty> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line"><tr>
              <th className="px-4 py-3">Booking</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Pickup → Return</th><th className="px-4 py-3">Items</th><th className="px-4 py-3 text-right">Total</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {list.data!.rows.map((b) => {
                const s = STATUS[b.status];
                const top = b.booking_items.filter((i) => !i.parent_item_id);
                return (
                  <tr key={b.id} className="hover:bg-soft/50 cursor-pointer" onClick={() => { location.hash = `#/bookings/${b.id}`; }}>
                    <td className="px-4 py-3"><p className="font-mono font-bold">{b.ref}</p><span className={s?.cls}>{s?.label ?? b.status}</span></td>
                    <td className="px-4 py-3">
                      <p className="font-semibold">{b.customer?.full_name ?? '—'}</p>
                      <p className="text-xs text-dim">{b.customer?.phone} <span className={ID_BADGE[b.customer?.id_status ?? 'none']}>ID {b.customer?.id_status}</span></p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{fmtWhen(b.pickup_at)}<br /><span className="text-dim">→ {fmtWhen(b.return_at)}</span></td>
                    <td className="px-4 py-3 max-w-[260px]">{top.map((i) => `${i.kit?.name ?? i.product?.name}${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ')}</td>
                    <td className="px-4 py-3 text-right font-semibold">{inr(b.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex justify-between items-center px-4 py-3 border-t border-line">
            <button className="btn-outline btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>← Previous</button>
            <span className="text-xs text-dim">{list.data!.count} bookings · page {page + 1} of {pages}</span>
            <button className="btn-outline btn-sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        </div>
      )}

    </>
  );
}
