import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, Empty } from '../ui';

type Alloc = {
  id: string; period: string;
  unit: { id: string; asset_tag: string; serial_no: string | null; product: { id: string; name: string } };
  item: { id: string; status: string; booking: { id: string; ref: string; status: string; customer: { full_name: string | null } | null } };
};
type Maint = { id: string; period: string; reason: string | null; unit: { id: string; asset_tag: string; product: { id: string; name: string } } };

const DAY = 86400_000;
// Postgres returns ranges like ["2026-12-02 08:00:00+00","2026-12-02 14:00:00+00")
const pgDate = (v: string) => new Date(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).getTime();
const parseRange = (r: string) => {
  const m = r.match(/^[[(]"?([^",]+)"?,"?([^")]*)"?[\])]$/);
  return m ? [pgDate(m[1]), m[2] ? pgDate(m[2]) : Infinity] : [0, 0];
};
const COLOR: Record<string, string> = { approved: 'bg-info/80', active: 'bg-brand text-night', completed: 'bg-dim/60', pending: 'bg-warn/70' };

export default function Calendar() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const [from, setFrom] = useState(today.getTime());
  const [days, setDays] = useState(7);
  const [q, setQ] = useState('');
  const to = from + days * DAY;

  const data = useQuery({
    queryKey: ['calendar', from, days],
    queryFn: async () => {
      const range = `[${new Date(from).toISOString()},${new Date(to).toISOString()})`;
      const [a, m] = await Promise.all([
        supabase().from('booking_item_units')
          .select('id, period, unit:product_units(id, asset_tag, serial_no, product:products(id, name)), item:booking_items(id, status, booking:bookings(id, ref, status, customer:profiles!bookings_customer_id_fkey(full_name)))')
          .eq('released', false).filter('period', 'ov', range).limit(2000),
        supabase().from('maintenance_blocks').select('id, period, reason, unit:product_units(id, asset_tag, product:products(id, name))').filter('period', 'ov', range),
      ]);
      if (a.error) throw a.error;
      return { allocs: a.data as unknown as Alloc[], maint: (m.data ?? []) as unknown as Maint[] };
    },
  });

  const rows = useMemo(() => {
    const map = new Map<string, { unitId: string; tag: string; product: string; bars: { start: number; end: number; label: string; cls: string; href?: string; title: string }[] }>();
    const add = (unit: { id: string; asset_tag: string; product: { name: string } }) => {
      if (!map.has(unit.id)) map.set(unit.id, { unitId: unit.id, tag: unit.asset_tag, product: unit.product.name, bars: [] });
      return map.get(unit.id)!;
    };
    data.data?.allocs.forEach((a) => {
      const [s, e] = parseRange(a.period);
      const b = a.item.booking;
      add(a.unit).bars.push({ start: s, end: e, label: `${b.ref.slice(-5)} ${b.customer?.full_name ?? ''}`, cls: COLOR[b.status] ?? 'bg-dim/50', href: `#/bookings/${b.id}`, title: `${b.ref} · ${b.customer?.full_name ?? ''} · ${b.status}` });
    });
    data.data?.maint.forEach((m) => {
      const [s, e] = parseRange(m.period);
      add(m.unit).bars.push({ start: s, end: e, label: 'Maintenance', cls: 'bg-bad text-white dark:text-night', title: m.reason ?? 'Maintenance' });
    });
    const term = q.trim().toLowerCase();
    return [...map.values()].filter((r) => !term || r.product.toLowerCase().includes(term) || r.tag.toLowerCase().includes(term))
      .sort((a, b) => a.product.localeCompare(b.product) || a.tag.localeCompare(b.tag));
  }, [data.data, q]);

  const pct = (t: number) => Math.max(0, Math.min(100, ((t - from) / (to - from)) * 100));
  const dayCols = Array.from({ length: days }, (_, i) => new Date(from + i * DAY));
  const nowPct = pct(Date.now());

  return (
    <>
      <PageHeader title="Availability" sub="Which unit is booked when. Only units with bookings or maintenance in this window are listed. Schedule maintenance in Units & stock." />
      <div className="flex flex-wrap gap-2 mb-4 items-center">
        <button className="btn-outline btn-sm" onClick={() => setFrom((f) => f - days * DAY)}>← Earlier</button>
        <button className="btn-outline btn-sm" onClick={() => setFrom(today.getTime())}>Today</button>
        <button className="btn-outline btn-sm" onClick={() => setFrom((f) => f + days * DAY)}>Later →</button>
        <select className="input h-9 w-28" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days shown"><option value={3}>3 days</option><option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option></select>
        <input className="input h-9 max-w-xs" placeholder="Filter product or tag" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter" />
        <span className="ml-auto flex gap-3 text-xs">
          <span className="flex items-center gap-1"><i className="size-3 rounded bg-info/80" />Confirmed</span>
          <span className="flex items-center gap-1"><i className="size-3 rounded bg-brand" />Out</span>
          <span className="flex items-center gap-1"><i className="size-3 rounded bg-dim/60" />Returned</span>
          <span className="flex items-center gap-1"><i className="size-3 rounded bg-bad/70" />Maintenance</span>
        </span>
      </div>
      {data.isLoading ? <Loading /> : data.error ? <ErrorBox error={data.error} /> : !rows.length ? <Empty>Nothing booked in this window. All units are free.</Empty> : (
        <div className="card overflow-x-auto">
          <div className="min-w-[900px]">
            <div className="grid grid-cols-[220px_1fr] border-b border-line text-xs text-dim">
              <div className="px-3 py-2 font-bold uppercase tracking-wider">Unit</div>
              <div className="relative grid" style={{ gridTemplateColumns: `repeat(${days}, 1fr)` }}>
                {dayCols.map((d) => (
                  <div key={d.getTime()} className={`px-2 py-2 border-l border-line ${d.toDateString() === new Date().toDateString() ? 'text-ink font-bold' : ''}`}>
                    {d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                  </div>
                ))}
              </div>
            </div>
            {rows.map((r) => (
              <div key={r.unitId} className="grid grid-cols-[220px_1fr] border-b border-line last:border-0">
                <div className="px-3 py-2 text-sm"><p className="font-semibold truncate">{r.product}</p><p className="font-mono text-xs text-dim">{r.tag}</p></div>
                <div className="relative h-14" style={{ backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent calc(${100 / days}% - 1px), var(--line) calc(${100 / days}% - 1px), var(--line) ${100 / days}%)` }}>
                  {nowPct > 0 && nowPct < 100 && <div className="absolute inset-y-0 w-0.5 bg-bad z-10" style={{ left: `${nowPct}%` }} />}
                  {r.bars.map((b, i) => {
                    const l = pct(b.start), w = Math.max(0.8, pct(b.end) - l);
                    const cls = `absolute top-2 h-10 rounded-md px-2 text-[11px] font-bold leading-10 truncate ${b.cls}`;
                    return b.href
                      ? <a key={i} href={b.href} title={b.title} className={`${cls} text-white hover:ring-2 ring-ink`} style={{ left: `${l}%`, width: `${w}%` }}>{b.label}</a>
                      : <span key={i} title={b.title} className={cls} style={{ left: `${l}%`, width: `${w}%` }}>{b.label}</span>;
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
