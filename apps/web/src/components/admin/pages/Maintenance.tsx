import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '../../../lib/supabase';
import { Modal, Loading, Empty, useToast, fmtDateTime } from '../ui';

type Block = { id: string; period: string; reason: string | null; unit: { id: string; asset_tag: string; product: { id: string; name: string } } };
type Clash = { id: string; item: { booking: { id: string; ref: string; status: string } } };

// Postgres range text → [startISO, endISO]
const pgDate = (v: string) => new Date(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toISOString();
export const parseRange = (r: string): [string, string] => {
  const m = r.match(/^[[(]"?([^",]+)"?,"?([^")]*)"?[\])]$/);
  return m ? [pgDate(m[1]), m[2] ? pgDate(m[2]) : ''] : ['', ''];
};
// <input type="datetime-local"> value in the browser's time zone
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Book a unit out for service between two times; new bookings will not get this unit then. */
export function ScheduleMaintenance({ unit, onClose, onDone }: { unit: { id: string; asset_tag: string; product: { name: string } }; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const now = new Date(); now.setMinutes(0, 0, 0); now.setHours(now.getHours() + 1);
  const [from, setFrom] = useState(local(now));
  const [to, setTo] = useState(local(new Date(now.getTime() + 2 * 86400_000)));
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const valid = !!from && !!to && new Date(to) > new Date(from);
  const range = valid ? `[${new Date(from).toISOString()},${new Date(to).toISOString()})` : null;

  useEffect(() => setAck(false), [from, to]);

  const clashes = useQuery({
    queryKey: ['maint-clash', unit.id, range],
    enabled: !!range,
    queryFn: async () => {
      const [a, m] = await Promise.all([
        supabase().from('booking_item_units').select('id, item:booking_items(booking:bookings(id, ref, status))')
          .eq('unit_id', unit.id).eq('released', false).filter('period', 'ov', range!),
        supabase().from('maintenance_blocks').select('id').eq('unit_id', unit.id).filter('period', 'ov', range!),
      ]);
      if (a.error) throw a.error;
      if (m.error) throw m.error;
      return { bookings: (a.data as unknown as Clash[]).filter((c) => c.item.booking.status !== 'completed'), maint: m.data.length };
    },
  });
  const nBook = clashes.data?.bookings.length ?? 0;

  const save = useMutation({
    mutationFn: async () => {
      const { data: u } = await supabase().auth.getUser();
      const { error } = await supabase().from('maintenance_blocks').insert({ unit_id: unit.id, period: range, reason: reason.trim(), created_by: u.user?.id });
      if (error) throw error;
    },
    onSuccess: () => { toast('Maintenance scheduled'); onDone(); },
    onError: (e) => toast(friendlyError(e), false),
  });

  return (
    <Modal title={`Schedule maintenance · ${unit.asset_tag}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-dim">{unit.product.name}. New bookings will not get this unit during this time. The unit stays "available" for the rest of the time.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="mb-from">From</label>
            <input id="mb-from" type="datetime-local" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="mb-to">Until</label>
            <input id="mb-to" type="datetime-local" className="input" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {!valid && <p className="text-sm text-bad">"Until" must be after "From".</p>}
        <div>
          <label className="label" htmlFor="mb-reason">Reason</label>
          <input id="mb-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Sensor cleaning at service centre" />
        </div>
        {clashes.data && clashes.data.maint > 0 && <p className="text-sm text-warn">This unit already has maintenance scheduled in this time.</p>}
        {nBook > 0 && (
          <div className="rounded-xl bg-warn/10 p-3 text-sm space-y-2">
            <p className="text-warn font-bold">This unit is already allocated to {nBook === 1 ? 'a booking' : `${nBook} bookings`} in this time:</p>
            <p className="flex flex-wrap gap-2">
              {clashes.data!.bookings.map((c) => <a key={c.id} className="link" href={`#/bookings/${c.item.booking.id}`}>{c.item.booking.ref}</a>)}
            </p>
            <p className="text-dim">Those bookings keep this unit. Change the dates, or give those bookings another unit at pickup.</p>
            <label className="flex gap-2 items-center cursor-pointer"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Schedule it anyway</label>
          </div>
        )}
        <button type="button" className="btn-primary w-full" disabled={!valid || !reason.trim() || clashes.isLoading || (nBook > 0 && !ack) || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : 'Schedule maintenance'}
        </button>
      </div>
    </Modal>
  );
}

/** Current and upcoming maintenance windows, with Remove for managers. */
export function MaintenanceList({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ['maintenance', 'upcoming'],
    queryFn: async () => {
      const { data, error } = await supabase().from('maintenance_blocks')
        .select('id, period, reason, unit:product_units(id, asset_tag, product:products(id, name))')
        .filter('period', 'ov', `[${new Date().toISOString()},)`).limit(200);
      if (error) throw error;
      return (data as unknown as Block[]).map((b) => ({ ...b, r: parseRange(b.period) })).sort((a, b) => a.r[0].localeCompare(b.r[0]));
    },
  });
  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase().from('maintenance_blocks').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => { toast('Maintenance removed'); qc.invalidateQueries({ queryKey: ['maintenance'] }); qc.invalidateQueries({ queryKey: ['calendar'] }); },
    onError: (e) => toast(friendlyError(e), false),
  });

  return (
    <>
      <h2 className="mt-10 mb-1 font-bold text-lg">Scheduled maintenance</h2>
      <p className="mb-3 text-sm text-dim">Current and upcoming service windows. Use "Maintenance…" on a unit above to add one.</p>
      {list.isLoading ? <Loading /> : !list.data?.length ? <Empty>No maintenance scheduled.</Empty> : (
        <ul className="card divide-y divide-line text-sm">
          {list.data.map((b) => {
            const now = new Date().toISOString();
            const on = b.r[0] <= now;
            return (
              <li key={b.id} className="px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-mono text-xs">{b.unit.asset_tag}</span>
                <a className="font-semibold hover:underline" href={`#/products/${b.unit.product.id}`}>{b.unit.product.name}</a>
                {on ? <span className="badge-warn">now</span> : <span className="badge-dim">upcoming</span>}
                <span className="text-dim">{fmtDateTime(b.r[0])} → {b.r[1] ? fmtDateTime(b.r[1]) : 'open-ended'}</span>
                <span className="text-dim">{b.reason}</span>
                {canEdit && (
                  <button className="btn-ghost btn-sm ml-auto" disabled={del.isPending}
                    onClick={() => confirm(`Remove maintenance for ${b.unit.asset_tag}? The unit becomes bookable for that time.`) && del.mutate(b.id)}>Remove</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
