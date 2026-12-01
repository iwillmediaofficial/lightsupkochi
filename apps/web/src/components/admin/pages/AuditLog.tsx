import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, Empty, fmtDateTime } from '../ui';

type Row = { id: number; actor_id: string | null; action: string; entity: string; entity_id: string | null; data: Record<string, unknown> | null; created_at: string };
const PAGE = 50;

export default function AuditLog() {
  const [entity, setEntity] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  const q = useQuery({
    queryKey: ['audit', entity, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let req = supabase().from('audit_log').select('id, actor_id, action, entity, entity_id, data, created_at').order('id', { ascending: false }).range(page * PAGE, page * PAGE + PAGE);
      if (entity) req = req.eq('entity', entity);
      const { data, error } = await req;
      if (error) throw error;
      const rows = data as Row[];
      // resolve actor names in one query
      const ids = [...new Set(rows.map((r) => r.actor_id).filter(Boolean))] as string[];
      const names: Record<string, string> = {};
      if (ids.length) {
        const { data: ps } = await supabase().from('profiles').select('id, full_name, email').in('id', ids);
        ps?.forEach((p) => (names[p.id] = p.full_name ?? p.email));
      }
      return { rows: rows.slice(0, PAGE), more: rows.length > PAGE, names };
    },
  });

  return (
    <>
      <PageHeader
        title="Audit log"
        sub="Every change to products, prices, settings, staff and bookings, and every ID document view."
        actions={
          <select className="input h-10 w-48" value={entity} onChange={(e) => { setEntity(e.target.value); setPage(0); }} aria-label="Filter by area">
            <option value="">All areas</option>
            {['profiles', 'staff_invites', 'settings', 'id_documents', 'products', 'kits', 'product_units', 'pricing_rules', 'coupons', 'bookings', 'charges', 'deposits'].map((e) => (
              <option key={e} value={e}>{e.replace('_', ' ')}</option>
            ))}
          </select>
        }
      />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data!.rows.length ? <Empty>Nothing recorded yet.</Empty> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line">
              <tr><th className="px-4 py-3">When</th><th className="px-4 py-3">Who</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Area</th><th className="px-4 py-3">Details</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {q.data!.rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="px-4 py-3 whitespace-nowrap text-dim">{fmtDateTime(r.created_at)}</td>
                  <td className="px-4 py-3">{r.actor_id ? q.data!.names[r.actor_id] ?? 'User' : <span className="text-dim">System</span>}</td>
                  <td className="px-4 py-3"><span className={r.action === 'delete' ? 'badge-bad' : r.action === 'view' ? 'badge-warn' : 'badge-dim'}>{r.action}</span></td>
                  <td className="px-4 py-3">{r.entity.replace('_', ' ')}</td>
                  <td className="px-4 py-3 max-w-[420px]">
                    <button className="text-xs font-bold text-dim hover:text-ink" onClick={() => setOpen(open === r.id ? null : r.id)}>
                      {open === r.id ? 'Hide' : r.action === 'update' ? `${Object.keys(r.data ?? {}).join(', ')}` : 'Show'}
                    </button>
                    {open === r.id && <pre className="mt-2 text-[11px] bg-soft rounded-lg p-3 overflow-x-auto whitespace-pre-wrap break-all">{JSON.stringify(r.data, null, 2)}</pre>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between items-center px-4 py-3 border-t border-line">
            <button className="btn-outline btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>← Newer</button>
            <span className="text-xs text-dim">Page {page + 1}</span>
            <button className="btn-outline btn-sm" disabled={!q.data!.more} onClick={() => setPage((p) => p + 1)}>Older →</button>
          </div>
        </div>
      )}
    </>
  );
}
