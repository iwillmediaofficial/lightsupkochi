import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError, atLeast, type Me } from '../../../lib/supabase';
import { fmtWhen } from '../../../lib/cart';
import { STATUS } from '../../account/MyBookings';
import IdViewer from '../IdViewer';
import StaffIdCapture from '../StaffIdCapture';
import { deleteIdDocuments } from '../../../lib/kyc';
import { PageHeader, Loading, ErrorBox, Empty, useToast, inr, fmtDateTime } from '../ui';

type Row = { id: string; full_name: string | null; phone: string | null; email: string | null; id_status: string; is_blacklisted: boolean; is_walkin: boolean; created_at: string; bookings: { count: number }[] };
const PAGE = 30;
const ID_BADGE: Record<string, string> = { verified: 'badge-ok', pending: 'badge-warn', rejected: 'badge-bad', none: 'badge-dim' };

export default function Customers({ me, sub }: { me: Me; sub: string }) {
  if (sub) return <CustomerDetail id={sub} me={me} />;
  return <CustomerList />;
}

function CustomerList() {
  const [q, setQ] = useState('');
  const [deb, setDeb] = useState('');
  const [filter, setFilter] = useState<'' | 'id-pending' | 'blacklisted' | 'walkin'>('');
  const [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setDeb(q.trim()); setPage(0); }, 250); return () => clearTimeout(t); }, [q]);

  const list = useQuery({
    queryKey: ['customers', deb, filter, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let req = supabase().from('profiles').select('id, full_name, phone, email, id_status, is_blacklisted, is_walkin, created_at, bookings!bookings_customer_id_fkey(count)', { count: 'exact' })
        .eq('role', 'customer').order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
      if (deb) { const s = deb.replace(/[%,()]/g, ' '); req = req.or(`full_name.ilike.%${s}%,phone.ilike.%${s.replace(/\D/g, '') || s}%,email.ilike.%${s}%`); }
      if (filter === 'id-pending') req = req.eq('id_status', 'pending');
      if (filter === 'blacklisted') req = req.eq('is_blacklisted', true);
      if (filter === 'walkin') req = req.eq('is_walkin', true);
      const { data, error, count } = await req;
      if (error) throw error;
      return { rows: data as unknown as Row[], count: count ?? 0 };
    },
  });
  const pages = Math.max(1, Math.ceil((list.data?.count ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Customers" sub="Online and walk-in customers. Verify IDs, add notes, see their history." actions={<a href="#/walk-in" className="btn-primary">+ Walk-in booking</a>} />
      <div className="flex flex-wrap gap-2 mb-4">
        <input className="input max-w-sm" type="search" placeholder="Name, mobile or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        {[['', 'All'], ['id-pending', 'ID to verify'], ['walkin', 'Walk-in'], ['blacklisted', 'Blacklisted']].map(([v, l]) => (
          <button key={v} className={`rounded-full px-4 h-11 text-sm font-bold border ${filter === v ? 'bg-ink text-bg border-ink' : 'border-line bg-surface'}`} onClick={() => { setFilter(v as typeof filter); setPage(0); }}>{l}</button>
        ))}
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data!.rows.length ? <Empty>No customers found.</Empty> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line"><tr>
              <th className="px-4 py-3">Customer</th><th className="px-4 py-3">Contact</th><th className="px-4 py-3">ID</th><th className="px-4 py-3 text-center">Bookings</th><th className="px-4 py-3">Since</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {list.data!.rows.map((c) => (
                <tr key={c.id} className="hover:bg-soft/50 cursor-pointer" onClick={() => { location.hash = `#/customers/${c.id}`; }}>
                  <td className="px-4 py-3 font-semibold">{c.full_name ?? '—'} {c.is_walkin && <span className="badge-dim ml-1">walk-in</span>}{c.is_blacklisted && <span className="badge-bad ml-1">blacklisted</span>}</td>
                  <td className="px-4 py-3 text-dim">{c.phone}<br />{c.email}</td>
                  <td className="px-4 py-3"><span className={ID_BADGE[c.id_status]}>{c.id_status}</span></td>
                  <td className="px-4 py-3 text-center">{c.bookings[0]?.count ?? 0}</td>
                  <td className="px-4 py-3 text-dim">{new Date(c.created_at).toLocaleDateString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between items-center px-4 py-3 border-t border-line">
            <button className="btn-outline btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>← Previous</button>
            <span className="text-xs text-dim">{list.data!.count} customers · page {page + 1} of {pages}</span>
            <button className="btn-outline btn-sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        </div>
      )}
    </>
  );
}

function CustomerDetail({ id, me }: { id: string; me: Me }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [capture, setCapture] = useState(false);
  const [note, setNote] = useState('');
  const c = useQuery({
    queryKey: ['customer', id],
    queryFn: async () => {
      const { data, error } = await supabase().from('profiles').select('*').eq('id', id).single();
      if (error) throw error;
      return data;
    },
  });
  const bookings = useQuery({
    queryKey: ['customer-bookings', id],
    queryFn: async () => {
      const { data } = await supabase().from('bookings').select('id, ref, status, pickup_at, return_at, total').eq('customer_id', id).order('created_at', { ascending: false }).limit(50);
      return data ?? [];
    },
  });
  const notes = useQuery({
    queryKey: ['customer-notes', id],
    queryFn: async () => {
      const { data } = await supabase().from('customer_notes').select('id, note, created_at, author:profiles!customer_notes_created_by_fkey(full_name)').eq('customer_id', id).order('created_at', { ascending: false });
      return (data ?? []) as unknown as { id: string; note: string; created_at: string; author: { full_name: string } | null }[];
    },
  });
  const refresh = () => qc.invalidateQueries();

  const addNote = useMutation({
    mutationFn: async () => {
      const { error } = await supabase().rpc('add_customer_note', { p_customer: id, p_note: note });
      if (error) throw error;
    },
    onSuccess: () => { setNote(''); qc.invalidateQueries({ queryKey: ['customer-notes', id] }); },
    onError: (e) => toast(friendlyError(e), false),
  });

  async function blacklist(on: boolean) {
    const reason = on ? prompt('Why is this customer blacklisted? Staff will see this when booking.') : null;
    if (on && !reason) return;
    const { error } = await supabase().rpc('set_blacklist', { p_user: id, p_blacklisted: on, p_reason: reason });
    if (error) return toast(friendlyError(error), false);
    toast(on ? 'Customer blacklisted' : 'Blacklist removed'); refresh();
  }
  async function setDiscount() {
    const v = prompt('Customer discount % on every booking (0 to remove)', String(c.data?.customer_discount_pct ?? 0));
    if (v == null) return;
    const { error } = await supabase().rpc('set_customer_discount', { p_user: id, p_pct: Number(v) || 0 });
    if (error) return toast(friendlyError(error), false);
    toast('Discount saved'); refresh();
  }

  if (c.isLoading) return <Loading />;
  if (c.error) return <ErrorBox error={c.error} />;
  const p = c.data!;
  const spent = (bookings.data ?? []).filter((b) => ['completed', 'active', 'approved'].includes(b.status)).reduce((s, b) => s + Number(b.total), 0);

  return (
    <>
      <a href="#/customers" className="text-sm text-dim hover:text-ink">← All customers</a>
      <PageHeader title={p.full_name ?? 'Customer'} sub={`${p.phone ?? ''}${p.email ? ` · ${p.email}` : ''}${p.is_walkin ? ' · walk-in (no online account yet)' : ''}`}
        actions={<a href="#/walk-in" className="btn-primary">+ New booking</a>} />
      {p.is_blacklisted && <p className="mb-4 rounded-xl bg-bad/10 text-bad px-4 py-3 text-sm font-semibold">⚠ Blacklisted: {p.blacklist_reason}</p>}
      <div className="grid gap-6 xl:grid-cols-[1fr_380px] items-start">
        <div className="space-y-6">
          <section className="card overflow-hidden">
            <h2 className="font-bold px-5 py-4 border-b border-line">Bookings <span className="text-dim font-normal text-sm">· {bookings.data?.length ?? 0} · {inr(spent)} rented</span></h2>
            {!bookings.data?.length ? <p className="p-5 text-sm text-dim">No bookings yet.</p> : (
              <ul className="divide-y divide-line">
                {bookings.data.map((b) => (
                  <li key={b.id}><a href={`#/bookings/${b.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3 hover:bg-soft/50">
                    <span className="font-mono font-bold">{b.ref}</span><span className={STATUS[b.status]?.cls}>{STATUS[b.status]?.label}</span>
                    <span className="text-sm text-dim flex-1">{fmtWhen(b.pickup_at)} → {fmtWhen(b.return_at)}</span><span className="font-semibold">{inr(b.total)}</span>
                  </a></li>
                ))}
              </ul>
            )}
          </section>
          <section className="card p-5">
            <h2 className="font-bold mb-3">Staff notes <span className="text-xs text-dim font-normal">(never shown to the customer)</span></h2>
            <div className="flex gap-2">
              <input className="input" placeholder="e.g. Regular, always on time. Prefers UPI." value={note} onChange={(e) => setNote(e.target.value)} aria-label="New note" />
              <button className="btn-dark shrink-0" disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate()}>Add</button>
            </div>
            <ul className="mt-4 space-y-3">
              {notes.data?.map((n) => <li key={n.id} className="text-sm"><p>{n.note}</p><p className="text-xs text-dim">{n.author?.full_name ?? 'Staff'} · {fmtDateTime(n.created_at)}</p></li>)}
            </ul>
          </section>
        </div>
        <aside className="space-y-6">
          <section className="card p-5 space-y-3">
            <h2 className="font-bold">ID document</h2>
            <IdViewer customerId={id} me={me} />
            {p.id_status !== 'verified' && (capture
              ? <StaffIdCapture customerId={id} onDone={() => { setCapture(false); toast('ID saved and verified'); refresh(); }} />
              : <button className="btn-outline btn-sm" onClick={() => setCapture(true)}>📷 Capture ID at counter</button>)}
          </section>
          <section className="card p-5 space-y-2 text-sm">
            <h2 className="font-bold mb-2">Details</h2>
            <p>{p.address_line ?? 'No address'}{p.city && `, ${p.city}`}{p.pincode && ` ${p.pincode}`}</p>
            <p>Customer since {new Date(p.created_at).toLocaleDateString('en-IN')}</p>
            <p>Terms accepted: {p.terms_accepted_at ? fmtDateTime(p.terms_accepted_at) : 'not yet'}</p>
            <p>Discount: <b>{Number(p.customer_discount_pct)}%</b></p>
            {atLeast(me.role, 'manager') && (
              <div className="flex flex-wrap gap-2 pt-2">
                <button className="btn-outline btn-sm" onClick={setDiscount}>Set discount</button>
                <button className={p.is_blacklisted ? 'btn-outline btn-sm' : 'btn-ghost btn-sm text-bad'} onClick={() => blacklist(!p.is_blacklisted)}>{p.is_blacklisted ? 'Remove from blacklist' : 'Blacklist'}</button>
              </div>
            )}
            {p.phone && <a className="btn-outline btn-sm" target="_blank" rel="noopener" href={`https://wa.me/91${String(p.phone).replace(/\D/g, '').slice(-10)}`}>WhatsApp</a>}
            {me.role === 'owner' && p.id_status !== 'none' && (
              <button className="btn-ghost btn-sm text-bad block" onClick={async () => {
                if (!confirm("Permanently delete this customer's ID photos? Use this when a customer asks you to remove their data. They will need to upload an ID again to book.")) return;
                try {
                  const { data } = await supabase().from('id_documents').select('id, front_key, back_key').eq('user_id', id);
                  const n = await deleteIdDocuments(data ?? []);
                  toast(`${n} ID document(s) deleted`); refresh();
                } catch (e) { toast(friendlyError(e), false); }
              }}>Delete ID documents</button>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
