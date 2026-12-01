import { useState } from 'react';
import { supabase, friendlyError } from '../../lib/supabase';
import { api } from '../../lib/api';
import { compressId } from '../../lib/images';

/** Staff photograph a customer's ID at the counter (phone camera or webcam). Saved as verified. */
export default function StaffIdCapture({ customerId, onDone }: { customerId: string; onDone: () => void }) {
  const [type, setType] = useState('driving_licence');
  const [last4, setLast4] = useState('');
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (!front) return setErr('Take a photo of the front of the ID.');
    setErr(null);
    try {
      setBusy('Compressing…');
      const f = await compressId(front);
      const b = back ? await compressId(back) : null;
      setBusy('Uploading…');
      const up = (blob: Blob, side: string) =>
        api<{ key: string }>(`/kyc/upload-for?customer=${customerId}&side=${side}`, { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: blob });
      const { key: fk } = await up(f, 'front');
      const bk = b ? (await up(b, 'back')).key : null;
      const { error } = await supabase().rpc('staff_submit_id', { p_customer: customerId, p_doc_type: type, p_last4: last4 || null, p_front_key: fk, p_back_key: bk });
      if (error) throw error;
      onDone();
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  const pick = (label: string, file: File | null, set: (f: File | null) => void) => (
    <label className="block cursor-pointer">
      <span className="label">{label}</span>
      <span className={`grid place-items-center h-20 rounded-xl border-2 border-dashed text-xs ${file ? 'border-ok text-ok' : 'border-line text-dim'}`}>
        {file ? `✓ ${file.name.slice(0, 22)}` : '📷 Camera / file'}
      </span>
      <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => set(e.target.files?.[0] ?? null)} />
    </label>
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <select className="input" value={type} onChange={(e) => setType(e.target.value)} aria-label="ID type">
          <option value="driving_licence">Driving Licence</option><option value="aadhaar">Aadhaar</option><option value="voter_id">Voter ID</option>
        </select>
        <input className="input font-mono" maxLength={4} placeholder="Last 4 digits" value={last4} onChange={(e) => setLast4(e.target.value.trim())} aria-label="Last 4 digits" />
      </div>
      <div className="grid grid-cols-2 gap-2">{pick('Front', front, setFront)}{pick('Back', back, setBack)}</div>
      {err && <p className="text-sm text-bad">{err}</p>}
      <button type="button" className="btn-dark w-full" disabled={!!busy} onClick={save}>{busy ?? 'Save ID (I checked the original)'}</button>
    </div>
  );
}
