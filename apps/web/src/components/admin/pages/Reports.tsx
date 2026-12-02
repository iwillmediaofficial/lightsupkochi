import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, Stat, inr } from '../ui';
import { toCsv } from './CsvTools';

type Report = {
  money: { rent: number; discounts: number; late: number; damage: number; net: number; waived: number };
  payments: Record<string, number>; paid_total: number; deposits_held: number;
  bookings: { total: number; by_status: Record<string, number>; online: number; walk_in: number; avg_value: number; extensions: number };
  customers: { new: number; active: number; repeat: number };
  top_items: { name: string; kind: string; rentals: number; qty: number; revenue: number; hours: number }[];
  utilisation: { name: string; units: number; busy_hours: number; pct: number }[];
  daily: { day: string; revenue: number; bookings: number }[];
};

const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const PRESETS: { key: string; label: string; range: () => [Date, Date] }[] = [
  { key: 'month', label: 'This month', range: () => { const n = new Date(); return [new Date(n.getFullYear(), n.getMonth(), 1), new Date(n.getFullYear(), n.getMonth() + 1, 1)]; } },
  { key: 'last-month', label: 'Last month', range: () => { const n = new Date(); return [new Date(n.getFullYear(), n.getMonth() - 1, 1), new Date(n.getFullYear(), n.getMonth(), 1)]; } },
  { key: '30', label: 'Last 30 days', range: () => { const e = new Date(startOfDay(new Date()).getTime() + 86400_000); return [new Date(e.getTime() - 30 * 86400_000), e]; } },
  { key: 'year', label: 'This year', range: () => { const n = new Date(); return [new Date(n.getFullYear(), 0, 1), new Date(n.getFullYear() + 1, 0, 1)]; } },
];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function download(name: string, rows: unknown[][]) {
  const url = URL.createObjectURL(new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Reports() {
  const [preset, setPreset] = useState('month');
  const [custom, setCustom] = useState<[string, string]>(() => { const [a, b] = PRESETS[0].range(); return [ymd(a), ymd(new Date(b.getTime() - 86400_000))]; });
  const [from, to] = useMemo<[Date, Date]>(() => {
    if (preset !== 'custom') return PRESETS.find((p) => p.key === preset)!.range();
    return [new Date(`${custom[0]}T00:00`), new Date(new Date(`${custom[1]}T00:00`).getTime() + 86400_000)];
  }, [preset, custom]);

  const q = useQuery({
    queryKey: ['report', from.toISOString(), to.toISOString()],
    queryFn: async () => {
      const { data, error } = await supabase().rpc('report_summary', { p_from: from.toISOString(), p_to: to.toISOString() });
      if (error) throw error;
      return data as Report;
    },
  });
  const r = q.data;
  const period = `${from.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} – ${new Date(to.getTime() - 1).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;

  return (
    <>
      <PageHeader title="Reports" sub={`Money is counted when charged (rent at booking, late/damage at return). ${period}`}
        actions={r && <button className="btn-outline" onClick={() => download(`report-${ymd(from)}-to-${ymd(new Date(to.getTime() - 1))}.csv`, [
          ['Section', 'Name', 'Value', 'Extra'],
          ['Money', 'Rent', r.money.rent, ''], ['Money', 'Discounts', -r.money.discounts, ''], ['Money', 'Late fees', r.money.late, ''],
          ['Money', 'Damage', r.money.damage, ''], ['Money', 'Net charged', r.money.net, ''], ['Money', 'Received (payments)', r.paid_total, ''],
          ...r.daily.map((d) => ['Daily', d.day, d.revenue, `${d.bookings} bookings`]),
          ...r.top_items.map((t) => ['Top items', t.name, t.revenue, `${t.rentals} rentals, ${t.hours} h`]),
          ...r.utilisation.map((u) => ['Utilisation %', u.name, u.pct, `${u.busy_hours} h on ${u.units} units`]),
        ])}>Export CSV</button>} />

      {/* filters: one row above the charts */}
      <div className="flex flex-wrap items-center gap-2 mb-6">
        {PRESETS.map((p) => (
          <button key={p.key} className={`rounded-full px-4 h-9 text-sm font-bold border ${preset === p.key ? 'bg-ink text-bg border-ink' : 'border-line bg-surface'}`} onClick={() => setPreset(p.key)}>{p.label}</button>
        ))}
        <span className="flex items-center gap-2 sm:ml-2 w-full sm:w-auto">
          <input type="date" className="input h-9 min-w-0 flex-1 sm:flex-none sm:w-auto" value={custom[0]} onChange={(e) => { setCustom([e.target.value, custom[1]]); setPreset('custom'); }} aria-label="From date" />
          <span className="text-dim">to</span>
          <input type="date" className="input h-9 min-w-0 flex-1 sm:flex-none sm:w-auto" value={custom[1]} min={custom[0]} onChange={(e) => { setCustom([custom[0], e.target.value]); setPreset('custom'); }} aria-label="To date" />
        </span>
      </div>

      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : r && (
        <div className="space-y-6">
          <div className="grid gap-4 grid-cols-2 xl:grid-cols-4">
            <Stat label="Net charged" value={inr(r.money.net)} hint={`Rent ${inr(r.money.rent)} · discounts −${inr(r.money.discounts)}`} />
            <Stat label="Received" value={inr(r.paid_total)} hint={Object.entries(r.payments).map(([m, a]) => `${m.toUpperCase()} ${inr(a)}`).join(' · ') || 'No payments recorded'} />
            <Stat label="Bookings" value={r.bookings.total} hint={`${r.bookings.online} online · ${r.bookings.walk_in} walk-in · avg ${inr(r.bookings.avg_value)}`} />
            <Stat label="Customers" value={r.customers.active} hint={`${r.customers.new} new · ${r.customers.repeat} repeat`} />
            <Stat label="Late fees" value={inr(r.money.late)} hint={r.money.waived ? `${inr(r.money.waived)} waived` : undefined} />
            <Stat label="Damage charges" value={inr(r.money.damage)} />
            <Stat label="Extensions approved" value={r.bookings.extensions} />
            <Stat label="Deposits held now" value={inr(r.deposits_held)} />
          </div>

          <RevenueChart daily={r.daily} />

          <div className="grid gap-6 xl:grid-cols-2 items-start">
            <section className="card overflow-hidden">
              <h2 className="px-5 py-4 border-b border-line font-bold">Top earning gear</h2>
              {!r.top_items.length ? <p className="p-5 text-sm text-dim">No rentals in this period.</p> : (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase tracking-wider text-dim"><tr><th className="px-5 py-2">Item</th><th className="px-3 py-2 text-right">Rentals</th><th className="px-3 py-2 text-right">Hours</th><th className="px-5 py-2 text-right">Revenue</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {r.top_items.map((t) => (
                      <tr key={t.name}><td className="px-5 py-2 font-semibold">{t.kind === 'kit' && <span className="badge-dim mr-1">Kit</span>}{t.name}</td>
                        <td className="px-3 py-2 text-right">{t.rentals}</td><td className="px-3 py-2 text-right">{t.hours}</td><td className="px-5 py-2 text-right font-semibold">{inr(t.revenue)}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <Utilisation rows={r.utilisation} />
          </div>
        </div>
      )}
    </>
  );
}

/* Single-series bar chart: one hue (brand ink), no legend (the title names it), hover tooltip per bar, table view below. */
function RevenueChart({ daily }: { daily: Report['daily'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...daily.map((d) => Number(d.revenue)));
  const step = Math.ceil(daily.length / 8);
  const nice = (n: number) => { const p = 10 ** Math.floor(Math.log10(n)); return Math.ceil(n / p) * p; };
  const top = nice(max);
  const total = daily.reduce((s, d) => s + Number(d.revenue), 0);

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-bold">Charged per day</h2>
          <p className="text-xs text-dim">Total {inr(total)} over {daily.length} days</p>
        </div>
        <button className="btn-ghost btn-sm" onClick={() => setTable((t) => !t)}>{table ? 'Show chart' : 'Show as table'}</button>
      </div>
      {table ? (
        <div className="mt-4 max-h-80 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim sticky top-0 bg-surface"><tr><th className="py-2">Day</th><th className="py-2 text-right">Bookings</th><th className="py-2 text-right">Charged</th></tr></thead>
            <tbody className="divide-y divide-line">{daily.map((d) => <tr key={d.day}><td className="py-1.5">{new Date(d.day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</td><td className="py-1.5 text-right">{d.bookings}</td><td className="py-1.5 text-right">{inr(d.revenue)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-[56px_1fr] gap-2">
          <div className="relative h-56 text-[11px] text-dim">
            {[1, 0.5, 0].map((f) => <span key={f} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - f) * 100}%` }}>{inr(top * f)}</span>)}
          </div>
          <div>
            <div className="relative h-56 border-b border-line" role="img" aria-label={`Charged per day, total ${inr(total)}`}>
              {[0.5, 1].map((f) => <div key={f} className="absolute inset-x-0 border-t border-dashed border-line" style={{ top: `${(1 - f) * 100}%` }} />)}
              <div className="absolute inset-0 flex items-end gap-[2px]">
                {daily.map((d, i) => {
                  const h = (Number(d.revenue) / top) * 100;
                  return (
                    <div key={d.day} className="relative flex-1 h-full flex items-end" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                      <div className={`w-full rounded-t-[4px] ${hover === i ? 'bg-ink' : 'bg-brand-ink dark:bg-brand'}`} style={{ height: `${h}%`, minHeight: Number(d.revenue) > 0 ? 3 : 0 }} />
                      {hover === i && (
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-10 whitespace-nowrap rounded-lg bg-night text-white px-3 py-2 text-xs shadow-card pointer-events-none">
                          <b>{new Date(d.day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</b><br />{inr(d.revenue)} · {d.bookings} booking{d.bookings === 1 ? '' : 's'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex gap-[2px] mt-1 text-[10px] text-dim">
              {daily.map((d, i) => <span key={d.day} className="flex-1 text-center overflow-visible whitespace-nowrap">{i % step === 0 ? new Date(d.day).getDate() : ''}</span>)}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function Utilisation({ rows }: { rows: Report['utilisation'] }) {
  const [show, setShow] = useState<'busy' | 'idle'>('busy');
  const list = show === 'busy' ? rows.slice(0, 12) : [...rows].sort((a, b) => a.pct - b.pct).slice(0, 12);
  return (
    <section className="card overflow-hidden">
      <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
        <h2 className="font-bold">How much gear is out</h2>
        <div className="flex gap-1">
          {(['busy', 'idle'] as const).map((k) => <button key={k} className={`btn-sm btn ${show === k ? 'bg-ink text-bg' : 'text-dim'}`} onClick={() => setShow(k)}>{k === 'busy' ? 'Busiest' : 'Most idle'}</button>)}
        </div>
      </div>
      <ul className="divide-y divide-line">
        {list.map((u) => (
          <li key={u.name} className="px-5 py-2.5 text-sm">
            <div className="flex justify-between gap-3"><span className="font-semibold truncate">{u.name}</span><span className="font-semibold">{u.pct}%</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-soft overflow-hidden" aria-hidden><div className="h-full rounded-full bg-brand-ink dark:bg-brand" style={{ width: `${Math.min(100, u.pct)}%` }} /></div>
            <p className="mt-1 text-xs text-dim">{u.busy_hours} h booked across {u.units} unit{u.units === 1 ? '' : 's'}</p>
          </li>
        ))}
      </ul>
      <p className="px-5 py-3 text-xs text-dim border-t border-line">Idle gear is a candidate for a discount rule, a kit, or selling.</p>
    </section>
  );
}
