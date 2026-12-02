import { useEffect, useState } from 'react';
import { supabase, friendlyError } from '../../lib/supabase';
import { api } from '../../lib/api';
import { compressId } from '../../lib/images';

const TYPES = [
  { v: 'aadhaar', label: 'Aadhaar', hint: 'Masked Aadhaar is fine: hide the first 8 digits.' },
  { v: 'voter_id', label: 'Voter ID', hint: 'Both sides of your EPIC card.' },
  { v: 'driving_licence', label: 'Driving Licence', hint: 'Both sides of your DL card.' },
] as const;

/**
 * One-time ID upload. Photos are compressed in the browser, sent to the PRIVATE storage bucket
 * through the API worker, then registered for staff review. Only staff can ever view them.
 */
export default function IdUpload({ onDone, rejectedReason }: { onDone: () => void; rejectedReason?: string | null }) {
  const [type, setType] = useState<(typeof TYPES)[number]['v']>('aadhaar');
  const [last4, setLast4] = useState('');
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!front || !back) return setError('Please add photos of the front and back.');
    if (last4 && !/^[0-9A-Za-z]{4}$/.test(last4)) return setError('Last 4 characters only, e.g. 1234.');
    try {
      setBusy('Preparing photos…');
      const [f, b] = await Promise.all([compressId(front), compressId(back)]);
      setBusy('Uploading securely…');
      const { key: frontKey } = await api<{ key: string }>('/kyc/upload?side=front', { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: f });
      const { key: backKey } = await api<{ key: string }>('/kyc/upload?side=back', { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: b });
      const { error: e } = await supabase().rpc('submit_id_document', { p_doc_type: type, p_last4: last4 || null, p_front_key: frontKey, p_back_key: backKey });
      if (e) throw e;
      onDone();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  const hint = TYPES.find((t) => t.v === type)!.hint;
  return (
    <div className="space-y-4">
      {rejectedReason && <p className="rounded-xl bg-bad/10 text-bad text-sm px-3.5 py-2.5">Your last ID was not accepted: {rejectedReason}. Please upload a clear photo.</p>}
      <fieldset>
        <legend className="label">ID type</legend>
        <div className="grid grid-cols-3 gap-2">
          {TYPES.map((t) => (
            <label key={t.v} className={`cursor-pointer rounded-xl border px-3 py-2.5 text-center text-sm font-bold ${type === t.v ? 'border-ink bg-soft' : 'border-line'}`}>
              <input type="radio" name="idtype" value={t.v} checked={type === t.v} onChange={() => setType(t.v)} className="sr-only" />
              {t.label}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-dim">{hint}</p>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <PhotoPick label="Front" file={front} onFile={setFront} />
        <PhotoPick label="Back" file={back} onFile={setBack} />
      </div>

      <div>
        <label className="label" htmlFor="last4">Last 4 digits of ID number (optional)</label>
        <input id="last4" className="input w-40 font-mono tracking-widest" maxLength={4} value={last4} onChange={(e) => setLast4(e.target.value.trim())} placeholder="1234" />
      </div>

      <p className="text-xs text-dim leading-relaxed">🔒 Your ID is stored privately and only our staff can view it, for rental verification only. You upload it once. <a href="/privacy" target="_blank" className="link">How we protect it</a></p>
      {error && <p role="alert" className="rounded-xl bg-bad/10 text-bad text-sm px-3.5 py-2.5">{error}</p>}
      <button type="button" className="btn-dark w-full" disabled={!!busy} onClick={submit}>{busy ?? 'Upload ID'}</button>
    </div>
  );
}

function PhotoPick({ label, file, onFile }: { label: string; file: File | null; onFile: (f: File | null) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <label className="block cursor-pointer">
      <span className="label">{label}</span>
      <span className="relative grid place-items-center aspect-[3/2] rounded-xl border-2 border-dashed border-line bg-bg overflow-hidden hover:border-ink">
        {url ? <img src={url} alt={`${label} of ID`} className="absolute inset-0 size-full object-cover" /> : (
          <span className="text-center text-xs text-dim px-2">📷<br />Take or choose a photo</span>
        )}
      </span>
      <input type="file" accept="image/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
    </label>
  );
}
