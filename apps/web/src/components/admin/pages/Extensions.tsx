import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase';
import { fmtWhen } from '../../../lib/cart';
import { PageHeader, Loading, ErrorBox, Empty, inr, fmtDateTime } from '../ui';

type Req = {
  id: string; status: string; extra_amount: number; customer_note: string | null; decision_reason: string | null; created_at: string;
  booking: { id: string; ref: string; customer: { full_name: string | null; phone: string | null } | null };
  extension_items: { id: string; current_due_at: string; requested_due_at: string; approved_due_at: string | null;
    item: { product: { name: string } | null; kit: { name: string } | null } }[];
};
const BADGE: Record<string, string> = { pending: 'badge-warn', approved: 'badge-ok', partially_approved: 'badge-ok', rejected: 'badge-bad', cancelled: 'badge-dim' };
const LABEL: Record<string, string> = { pending: 'Waiting', approved: 'Approved', partially_approved: 'Partly approved', rejected: 'Rejected', cancelled: 'Cancelled by customer' };

export default function Extensions() {
  const [status, setStatus] = useState<'pending' | 'done'>('pending');
  const q = useQuery({
    queryKey: ['extensions', status],
    refetchInterval: 60_000,
    queryFn: async () => {
      let req = supabase().from('extension_requests')
        .select('id, status, extra_amount, customer_note, decision_reason, created_at, booking:bookings!inner(id, ref, customer:profiles!bookings_customer_id_fkey(full_name, phone)), extension_items(id, current_due_at, requested_due_at, approved_due_at, item:booking_items(product:products(name), kit:kits(name)))')
        .order('created_at', { ascending: status === 'pending' }).limit(100);
      req = status === 'pending' ? req.eq('status', 'pending') : req.neq('status', 'pending');
      const { data, error } = await req;
      if (error) throw error;
      return data as unknown as Req[];
    },
  });

  return (
    <>
      <PageHeader title="Extensions" sub="Customers asking for more time. Open a request to approve it (fully, partly or with different times) or reject it." />
      <div className="flex gap-2 mb-4">
        {([['pending', 'Waiting for you'], ['done', 'Decided']] as const).map(([v, l]) => (
          <button key={v} className={`rounded-full px-4 h-9 text-sm font-bold border ${status === v ? 'bg-ink text-bg border-ink' : 'border-line bg-surface'}`} onClick={() => setStatus(v)}>{l}</button>
        ))}
      </div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data!.length ? <Empty>{status === 'pending' ? 'No extension requests waiting. 🎉' : 'No decided requests yet.'}</Empty> : (
        <ul className="space-y-3">
          {q.data!.map((r) => (
            <li key={r.id}>
              <a href={`#/bookings/${r.booking.id}`} className="card block p-5 hover:border-ink">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p><span className="font-mono font-bold">{r.booking.ref}</span> · <b>{r.booking.customer?.full_name}</b> <span className="text-dim text-sm">{r.booking.customer?.phone}</span></p>
                    <p className="text-xs text-dim mt-0.5">Requested {fmtDateTime(r.created_at)}{r.customer_note && ` · “${r.customer_note}”`}</p>
                  </div>
                  <div className="text-right">
                    <span className={BADGE[r.status]}>{LABEL[r.status] ?? r.status}</span>
                    <p className="mt-1 font-semibold">+{inr(r.extra_amount)}</p>
                  </div>
                </div>
                <ul className="mt-3 space-y-1 text-sm">
                  {r.extension_items.map((x) => (
                    <li key={x.id}>
                      <b>{x.item.kit ? `Kit: ${x.item.kit.name}` : x.item.product?.name}</b>{' '}
                      <span className="text-dim">{fmtWhen(x.current_due_at)} →</span> {fmtWhen(x.approved_due_at ?? x.requested_due_at)}
                      {x.approved_due_at && x.approved_due_at !== x.requested_due_at && <span className="text-xs text-dim"> (asked {fmtWhen(x.requested_due_at)})</span>}
                    </li>
                  ))}
                </ul>
                {r.decision_reason && <p className="mt-2 text-sm text-dim">Reason: {r.decision_reason}</p>}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
