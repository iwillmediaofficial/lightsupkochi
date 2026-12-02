import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, atLeast, type Me } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, Empty, Stat, fmtDateTime } from '../ui';
import { AdjustUnit } from './ProductEditor';
import { ScheduleMaintenance, MaintenanceList } from './Maintenance';

type U = { id: string; asset_tag: string; serial_no: string | null; status: string; condition: string; notes: string | null; product: { id: string; name: string } };
type Adj = { id: number; change: string; reason: string; created_at: string; product: { name: string } | null; unit: { asset_tag: string } | null };
const BADGE: Record<string, string> = { available: 'badge-ok', maintenance: 'badge-warn', retired: 'badge-dim', lost: 'badge-bad' };
const PAGE = 50;

export default function Inventory({ me }: { me: Me }) {
  const canEdit = atLeast(me.role, 'manager');
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [deb, setDeb] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [adjust, setAdjust] = useState<U | null>(null);
  const [maint, setMaint] = useState<U | null>(null);

  useEffect(() => { const t = setTimeout(() => { setDeb(q.trim()); setPage(0); }, 250); return () => clearTimeout(t); }, [q]);

  const counts = useQuery({
    queryKey: ['inventory', 'counts'],
    queryFn: async () => {
      const out: Record<string, number> = {};
      await Promise.all(['available', 'maintenance', 'retired', 'lost'].map(async (s) => {
        const { count } = await supabase().from('product_units').select('*', { count: 'exact', head: true }).eq('status', s);
        out[s] = count ?? 0;
      }));
      return out;
    },
  });

  const units = useQuery({
    queryKey: ['inventory', 'units', deb, status, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      // search by tag/serial directly, or by product name via an inner join filter
      let req = supabase().from('product_units')
        .select('id, asset_tag, serial_no, status, condition, notes, product:products!inner(id, name)', { count: 'exact' })
        .order('asset_tag').range(page * PAGE, page * PAGE + PAGE - 1);
      if (status) req = req.eq('status', status);
      if (deb) {
        const s = deb.replace(/[%,()]/g, ' ');
        const { data: ps } = await supabase().from('products').select('id').ilike('name', `%${s}%`).limit(200);
        const ids = (ps ?? []).map((p) => p.id);
        req = req.or([`asset_tag.ilike.%${s}%`, `serial_no.ilike.%${s}%`, ids.length ? `product_id.in.(${ids.join(',')})` : ''].filter(Boolean).join(','));
      }
      const { data, error, count } = await req;
      if (error) throw error;
      return { rows: data as unknown as U[], count: count ?? 0 };
    },
  });

  const log = useQuery({
    queryKey: ['inventory', 'log'],
    queryFn: async () => {
      const { data, error } = await supabase().from('stock_adjustments')
        .select('id, change, reason, created_at, product:products(name), unit:product_units(asset_tag)').order('id', { ascending: false }).limit(15);
      if (error) throw error;
      return data as unknown as Adj[];
    },
  });

  const pages = Math.max(1, Math.ceil((units.data?.count ?? 0) / PAGE));

  return (
    <>
      <PageHeader title="Units & stock" sub="Every physical item, by asset tag. Find a unit by tag, serial number or product name." />
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4 mb-6">
        <Stat label="Available" value={counts.data?.available ?? '…'} />
        <Stat label="In maintenance" value={counts.data?.maintenance ?? '…'} />
        <Stat label="Retired / sold" value={counts.data?.retired ?? '…'} />
        <Stat label="Lost" value={counts.data?.lost ?? '…'} />
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_200px] mb-4">
        <input className="input" type="search" placeholder="LUK-00012, serial number or product name…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Status">
          <option value="">All statuses</option>
          <option value="available">Available</option>
          <option value="maintenance">Maintenance</option>
          <option value="retired">Retired</option>
          <option value="lost">Lost</option>
        </select>
      </div>

      {units.isLoading ? <Loading /> : units.error ? <ErrorBox error={units.error} /> : !units.data!.rows.length ? <Empty>No units found.</Empty> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line"><tr>
              <th className="px-4 py-3">Asset tag</th><th className="px-4 py-3">Product</th><th className="px-4 py-3">Serial</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Notes</th><th className="px-4 py-3"></th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {units.data!.rows.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 font-mono text-xs">{u.asset_tag}</td>
                  <td className="px-4 py-2.5"><a className="hover:underline font-semibold" href={`#/products/${u.product.id}`}>{u.product.name}</a></td>
                  <td className="px-4 py-2.5 text-dim">{u.serial_no ?? '—'}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap"><span className={BADGE[u.status]}>{u.status}</span> <span className="text-xs text-dim">{u.condition}</span></td>
                  <td className="px-4 py-2.5 text-dim text-xs max-w-[240px] truncate">{u.notes ?? ''}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">{canEdit && <>
                    <button className="btn-ghost btn-sm" onClick={() => setMaint(u)}>Maintenance…</button>
                    <button className="btn-ghost btn-sm" onClick={() => setAdjust(u)}>Change…</button>
                  </>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between items-center px-4 py-3 border-t border-line">
            <button className="btn-outline btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>← Previous</button>
            <span className="text-xs text-dim">{units.data!.count} units · page {page + 1} of {pages}</span>
            <button className="btn-outline btn-sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        </div>
      )}

      <MaintenanceList canEdit={canEdit} />

      <h2 className="mt-10 mb-3 font-bold text-lg">Recent stock changes</h2>
      {log.isLoading ? <Loading /> : !log.data?.length ? <Empty>No changes recorded yet.</Empty> : (
        <ul className="card divide-y divide-line text-sm">
          {log.data.map((a) => (
            <li key={a.id} className="px-4 py-3 flex flex-wrap gap-x-4 gap-y-1">
              <span className="text-dim w-40">{fmtDateTime(a.created_at)}</span>
              <span className="font-mono text-xs">{a.unit?.asset_tag}</span>
              <span className="font-semibold">{a.product?.name}</span>
              <span className="badge-dim">{a.change}</span>
              <span className="text-dim">{a.reason}</span>
            </li>
          ))}
        </ul>
      )}

      {maint && <ScheduleMaintenance unit={maint} onClose={() => setMaint(null)} onDone={() => { setMaint(null); qc.invalidateQueries({ queryKey: ['maintenance'] }); qc.invalidateQueries({ queryKey: ['calendar'] }); }} />}
      {adjust && <AdjustUnit unit={adjust} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); qc.invalidateQueries({ queryKey: ['inventory'] }); }} />}
    </>
  );
}
