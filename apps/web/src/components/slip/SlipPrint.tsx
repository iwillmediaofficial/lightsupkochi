import { useEffect, useState } from 'react';
import { supabase, friendlyError } from '../../lib/supabase';

/**
 * Printable rental slip, rendered from the frozen snapshot saved at pickup / return.
 * Staff and the booking's own customer can open it (row-level security).
 * "Save as PDF" uses the browser's print dialog, so no PDF library is downloaded.
 */

type Unit = { tag: string; serial: string | null; condition?: string };
type Snap = {
  shop: { name: string; address: string; phone: string; hours: string; whatsapp: string };
  terms: string;
  booking: { id: string; ref: string; source: string; pickup_at: string; return_at: string; subtotal: number; discount_total: number; total: number; deposit_total: number; note: string | null };
  customer: { name: string; phone: string; email: string | null; address: string; id_type: string | null; id_last4: string | null };
  items: { name: string; kit: boolean; qty: number; due_at: string; returned_at: string | null; status: string; day_rate: number; hourly_rate: number; line_total: number; units: Unit[]; components: { name: string; qty: number; units: Unit[] }[] }[];
  charges: { type: string; description: string; amount: number; waived: boolean; waive_reason: string | null }[];
  deposits: { amount: number; mode: string; deduction_amount: number; deduction_reason: string | null; refunded_amount: number | null; refunded_at: string | null }[];
  payments: { amount: number; mode: string; reference: string | null; received_at: string }[];
  staff: string | null;
  generated_at: string;
};
type Slip = { id: string; kind: 'pickup' | 'extension' | 'return'; version: number; created_at: string; snapshot: Snap };

const ID_LABEL: Record<string, string> = { aadhaar: 'Aadhaar', voter_id: 'Voter ID', driving_licence: 'Driving Licence' };
const inr = (n: number) => (Number(n) < 0 ? '− ' : '') + '₹' + Math.abs(Math.round(Number(n))).toLocaleString('en-IN');
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function SlipPrint() {
  const [slip, setSlip] = useState<Slip | null>(null);
  const [qr, setQr] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const id = new URLSearchParams(location.search).get('id');
      if (!id) return setErr('No slip selected.');
      const { data: s } = await supabase().auth.getSession();
      if (!s.session) return location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
      const { data, error } = await supabase().from('rental_slips').select('id, kind, version, created_at, snapshot').eq('id', id).maybeSingle();
      if (error) return setErr(friendlyError(error));
      if (!data) return setErr('Slip not found, or you do not have access to it.');
      setSlip(data as Slip);
      const { default: qrcode } = await import('qrcode-generator');
      const code = qrcode(0, 'M');
      code.addData(`${location.origin}/admin#/bookings/${(data as Slip).snapshot.booking.id}`);
      code.make();
      setQr(code.createSvgTag({ cellSize: 3, margin: 0, scalable: true }));
      document.title = `${(data as Slip).snapshot.booking.ref} ${(data as Slip).kind} slip`;
    })();
  }, []);

  if (err) return <p className="p-10 text-center text-bad">{err}</p>;
  if (!slip) return <p className="p-10 text-center text-dim">Loading slip…</p>;

  const s = slip.snapshot;
  const isStaff = (() => { try { const r = localStorage.getItem('luk-role'); return !!r && r !== 'customer'; } catch { return false; } })();
  const backHref = isStaff ? `/admin#/bookings/${s.booking.id}` : '/account#bookings';
  const title = slip.kind === 'pickup' ? 'Rental slip' : slip.kind === 'return' ? 'Return slip' : 'Extension slip';
  const extra = s.charges.filter((c) => ['late', 'damage', 'penalty', 'adjustment'].includes(c.type));
  // booking.discount_total already includes manual adjustments; show those only once, on their own line
  const manualOff = s.charges.filter((c) => c.type === 'adjustment' && Number(c.amount) < 0).reduce((a, c) => a - Number(c.amount), 0);
  const ruleDiscount = Math.max(0, Number(s.booking.discount_total) - manualOff);
  const chargesTotal = s.charges.filter((c) => !c.waived).reduce((a, c) => a + Number(c.amount), 0);
  const paid = s.payments.reduce((a, p) => a + Number(p.amount), 0);
  const deducted = s.deposits.reduce((a, d) => a + Number(d.deduction_amount || 0), 0);
  const balance = chargesTotal - paid - deducted;
  const phone = s.customer.phone?.replace(/\D/g, '').slice(-10);
  const waText = encodeURIComponent(
    `${s.shop.name} · ${title} ${s.booking.ref}\n` +
    s.items.map((i) => `• ${i.name}${i.qty > 1 ? ` ×${i.qty}` : ''}, due ${when(i.due_at)}`).join('\n') +
    `\nTotal ${inr(s.booking.total)}${balance > 0 ? ` · Balance ${inr(balance)}` : ''}\nThank you for renting with us!`);

  return (
    <div className="slip-page min-h-dvh bg-soft print:bg-white py-8 print:py-0">
      <div className="no-print mx-auto max-w-[210mm] px-4 mb-4 flex flex-wrap gap-2 justify-end">
        <a className="btn-outline mr-auto" href={backHref}>← Back</a>
        <button className="btn-primary" onClick={() => window.print()}>Print / Save as PDF</button>
        {phone && <a className="btn-dark" target="_blank" rel="noopener" href={`https://wa.me/91${phone}?text=${waText}`}>Send summary on WhatsApp</a>}
      </div>

      <article className="slip mx-auto max-w-[210mm] bg-white text-black p-[12mm] shadow-card print:shadow-none text-[11.5px] leading-snug">
        {/* header */}
        <header className="flex justify-between items-start gap-6 border-b-2 border-black pb-4">
          <div className="flex gap-4 items-start">
            <img src="/brand/logo-print-2-480.webp" alt={s.shop.name} className="h-14 w-auto" />
            <div className="text-[10.5px]">
              <p>{s.shop.address}</p>
              <p>{s.shop.phone} · {s.shop.hours}</p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[18px] font-bold uppercase tracking-wide">{title}</p>
            <p className="font-mono text-[15px] font-bold">{s.booking.ref}{slip.version > 1 && ` · v${slip.version}`}</p>
            <p className="text-[10px]">Issued {when(slip.created_at)}</p>
          </div>
        </header>

        {/* parties & time */}
        <section className="grid grid-cols-[1fr_1fr_auto] gap-6 py-4 border-b border-black/30">
          <div>
            <p className="font-bold uppercase text-[10px] tracking-wider">Customer</p>
            <p className="text-[13px] font-bold">{s.customer.name}</p>
            <p>{s.customer.phone}{s.customer.email && ` · ${s.customer.email}`}</p>
            {s.customer.address && <p>{s.customer.address}</p>}
            {s.customer.id_type && <p>ID: {ID_LABEL[s.customer.id_type] ?? s.customer.id_type}{s.customer.id_last4 && ` (••••${s.customer.id_last4})`}</p>}
          </div>
          <div>
            <p className="font-bold uppercase text-[10px] tracking-wider">Rental period</p>
            <p>Pickup: <b>{when(s.booking.pickup_at)}</b></p>
            <p>Return by: <b>{when(s.booking.return_at)}</b></p>
            {s.booking.note && <p className="mt-1">Note: {s.booking.note}</p>}
          </div>
          {qr && <div className="size-[26mm]" aria-label="QR code for this booking" dangerouslySetInnerHTML={{ __html: qr }} />}
        </section>

        {/* items */}
        <table className="w-full mt-4 border-collapse">
          <thead>
            <tr className="border-b-2 border-black text-left text-[10px] uppercase tracking-wider">
              <th className="py-1.5">Item & serial numbers</th><th className="py-1.5 w-10 text-center">Qty</th>
              <th className="py-1.5 w-32">Due</th>{slip.kind === 'return' && <th className="py-1.5 w-32">Returned</th>}<th className="py-1.5 w-20 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {s.items.map((i, n) => (
              <tr key={n} className="border-b border-black/20 align-top">
                <td className="py-2 pr-3">
                  <p className="font-bold">{i.kit ? `Kit: ${i.name}` : i.name}</p>
                  {i.units.length > 0 && <p className="font-mono text-[10px]">{i.units.map((u) => `${u.tag}${u.serial ? ` (S/N ${u.serial})` : ''}`).join(', ')}</p>}
                  {i.components.map((c, k) => (
                    <p key={k} className="text-[10px]">• {c.name}{c.qty > 1 && ` ×${c.qty}`}{c.units.length > 0 && <span className="font-mono"> {c.units.map((u) => `${u.tag}${u.serial ? ` (S/N ${u.serial})` : ''}`).join(', ')}</span>}</p>
                  ))}
                  <p className="text-[10px]">{inr(i.day_rate)}/day · {inr(i.hourly_rate)}/hr</p>
                </td>
                <td className="py-2 text-center">{i.qty}</td>
                <td className="py-2">{when(i.due_at)}</td>
                {slip.kind === 'return' && <td className="py-2">{i.returned_at ? when(i.returned_at) : 'still out'}</td>}
                <td className="py-2 text-right">{inr(i.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* totals */}
        <section className="mt-4 grid grid-cols-[1fr_260px] gap-8">
          <div className="text-[10.5px]">
            {s.deposits.map((d, k) => (
              <p key={k}>Deposit: <b>{inr(d.amount)}</b> ({d.mode}){d.refunded_at ? ` · refunded ${inr(d.refunded_amount ?? 0)}` : ' · held until return'}{Number(d.deduction_amount) > 0 && ` · deducted ${inr(d.deduction_amount)} (${d.deduction_reason})`}</p>
            ))}
            {s.payments.map((p, k) => <p key={k}>Paid {inr(p.amount)} by {p.mode.toUpperCase()} on {when(p.received_at)}{p.reference && ` (ref ${p.reference})`}</p>)}
          </div>
          <dl className="space-y-1">
            <div className="flex justify-between"><dt>Rental</dt><dd>{inr(s.booking.subtotal)}</dd></div>
            {ruleDiscount > 0 && <div className="flex justify-between"><dt>Discounts</dt><dd>− {inr(ruleDiscount)}</dd></div>}
            {extra.map((c, k) => (
              <div key={k} className={`flex justify-between ${c.waived ? 'line-through opacity-60' : ''}`}><dt className="pr-2">{c.description}</dt><dd>{inr(c.amount)}</dd></div>
            ))}
            {paid > 0 && <div className="flex justify-between"><dt>Paid</dt><dd>− {inr(paid)}</dd></div>}
            {deducted > 0 && <div className="flex justify-between"><dt>From deposit</dt><dd>− {inr(deducted)}</dd></div>}
            <div className="flex justify-between border-t-2 border-black pt-1.5 text-[14px] font-bold">
              <dt>{balance > 0 ? 'Balance due' : 'Balance'}</dt><dd>{inr(Math.max(0, balance))}</dd>
            </div>
          </dl>
        </section>

        {/* condition + terms + signatures */}
        {slip.kind === 'pickup' && (
          <section className="mt-5 border border-black/40 p-3 text-[10.5px]">
            <p className="font-bold uppercase text-[10px] tracking-wider mb-1">Condition check at pickup</p>
            <div className="grid grid-cols-4 gap-2">{['Body / housing', 'Lens / glass', 'Batteries & charger', 'Cables & accessories'].map((x) => <p key={x}>☐ {x}</p>)}</div>
          </section>
        )}
        <p className="mt-4 text-[10px] leading-relaxed"><b>Terms:</b> {s.terms} Late returns are charged hourly at the item's rates from the due time.</p>
        <section className="mt-10 grid grid-cols-2 gap-16 text-[10.5px]">
          <div className="border-t border-black pt-1">Customer signature · {s.customer.name}</div>
          <div className="border-t border-black pt-1">For {s.shop.name}{s.staff && ` · ${s.staff}`}</div>
        </section>
        <footer className="mt-6 text-center text-[9.5px]">Thank you for renting with {s.shop.name} · WhatsApp {s.shop.phone}</footer>
      </article>

      <style>{`
        @page { size: A4; margin: 0; }
        @media print {
          .no-print { display: none !important; }
          html, body { background: #fff !important; }
          .slip { max-width: none; }
        }
      `}</style>
    </div>
  );
}
