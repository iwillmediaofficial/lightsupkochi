import { useEffect, useState } from 'react';
import { supabase, friendlyError } from '../../lib/supabase';
import { toLocalInput, fmtWhen } from '../../lib/cart';
import { inr } from '../../lib/catalog';

export type ExtItem = { id: string; name: string; qty: number; due_at: string; status: string };
type QLine = { item: string; extra: number; hours_added: number; available: boolean; max_until: string | null };

/**
 * Ask for more time on some or all items. Shows the extra cost and whether the gear is free
 * before sending. Staff confirm the request (or use it directly with `staff`).
 */
export default function ExtendBooking({ bookingId, items, staff = false, onDone, onCancel }: {
  bookingId: string; items: ExtItem[]; staff?: boolean; onDone: () => void; onCancel: () => void;
}) {
  const open = items.filter((i) => i.status === 'reserved' || i.status === 'out');
  const [sel, setSel] = useState<Record<string, { on: boolean; until: string }>>(() =>
    Object.fromEntries(open.map((i) => [i.id, { on: true, until: toLocalInput(new Date(new Date(i.due_at).getTime() + 24 * 3600_000)) }])));
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState<{ extra: number; available: boolean; lines: QLine[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const chosen = open.filter((i) => sel[i.id]?.on);
  const payload = chosen.map((i) => ({ item: i.id, until: new Date(sel[i.id].until).toISOString() }));

  useEffect(() => {
    if (!payload.length) { setQuote(null); return; }
    const t = setTimeout(async () => {
      const { data, error } = await supabase().rpc('extension_quote', { p_booking: bookingId, p_items: payload });
      if (error) { setErr(friendlyError(error)); setQuote(null); } else { setErr(null); setQuote(data); }
    }, 300);
    return () => clearTimeout(t);
  }, [JSON.stringify(payload)]);

  async function submit() {
    setBusy(true);
    setErr(null);
    const { error } = staff
      ? await supabase().rpc('staff_extend', { p_booking: bookingId, p_items: payload, p_note: note || null })
      : await supabase().rpc('request_extension', { p_booking: bookingId, p_items: payload, p_note: note || null });
    setBusy(false);
    if (error) setErr(friendlyError(error).replace(/^[A-Z_]+:\s*/, ''));
    else onDone();
  }

  return (
    <div className="space-y-4 text-sm">
      <ul className="space-y-3">
        {open.map((i) => {
          const s = sel[i.id];
          const l = quote?.lines.find((x) => x.item === i.id);
          return (
            <li key={i.id} className="rounded-xl border border-line p-3">
              <label className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-semibold">
                <input type="checkbox" className="size-4" checked={s.on} onChange={(e) => setSel((x) => ({ ...x, [i.id]: { ...s, on: e.target.checked } }))} />
                <span className="flex-1 min-w-[60%]">{i.name}{i.qty > 1 && ` ×${i.qty}`}</span>
                <span className="w-full pl-7 sm:w-auto sm:pl-0 text-xs text-dim font-normal">now due {fmtWhen(i.due_at)}</span>
              </label>
              {s.on && (
                <div className="mt-2 pl-7 flex flex-wrap items-center gap-3">
                  <label className="text-xs text-dim" htmlFor={`until-${i.id}`}>New return</label>
                  <input id={`until-${i.id}`} type="datetime-local" className="input h-9 w-auto" step={900} min={toLocalInput(new Date(i.due_at))} value={s.until}
                    onChange={(e) => e.target.value && setSel((x) => ({ ...x, [i.id]: { ...s, until: e.target.value } }))} />
                  {[6, 24, 48].map((h) => (
                    <button key={h} type="button" className="btn-ghost btn-sm" onClick={() => setSel((x) => ({ ...x, [i.id]: { ...s, until: toLocalInput(new Date(new Date(i.due_at).getTime() + h * 3600_000)) } }))}>+{h < 24 ? `${h} h` : `${h / 24} day${h > 24 ? 's' : ''}`}</button>
                  ))}
                  {l && (l.available
                    ? <span className="text-ok font-semibold">+{l.hours_added} h · {inr(l.extra)}</span>
                    : <span className="text-bad font-semibold">Not free then{l.max_until ? `, possible until ${fmtWhen(l.max_until)}` : ''}</span>)}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!staff && <input className="input" placeholder="Message for the shop (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Message for the shop" />}
      {quote && <p className="text-base">Extra rent: <b>{inr(quote.extra)}</b> <span className="text-sm text-dim">· payable at return</span></p>}
      {err && <p role="alert" className="rounded-xl bg-bad/10 text-bad px-3 py-2">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy || !chosen.length || !quote?.available} onClick={submit}>
          {busy ? 'Sending…' : staff ? 'Extend now' : 'Send request'}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
      {!staff && <p className="text-xs text-dim">The shop confirms extensions. Your current return time stays until then.</p>}
    </div>
  );
}
