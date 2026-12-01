import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError, atLeast, type Me } from '../../lib/supabase';
import { CONFIG } from '../../lib/config';
import { useToast } from './ui';

type Doc = { id: string; doc_type: string; number_last4: string | null; front_key: string; back_key: string | null; status: string; reject_reason: string | null; created_at: string };
const LABEL: Record<string, string> = { aadhaar: 'Aadhaar', voter_id: 'Voter ID', driving_licence: 'Driving Licence' };

/** Fetch a private ID image through the API worker (staff only, every view is audit-logged). */
async function loadImage(key: string): Promise<string> {
  const { data } = await supabase().auth.getSession();
  const res = await fetch(`${CONFIG.apiUrl}/kyc/file?key=${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${data.session?.access_token}` } });
  if (!res.ok) throw new Error('Could not load ID image');
  return URL.createObjectURL(await res.blob());
}

export default function IdViewer({ customerId, me, compact = false }: { customerId: string; me: Me; compact?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [show, setShow] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const docs = useQuery({
    queryKey: ['id-docs', customerId],
    queryFn: async () => {
      const { data, error } = await supabase().from('id_documents').select('id, doc_type, number_last4, front_key, back_key, status, reject_reason, created_at').eq('user_id', customerId).order('created_at', { ascending: false });
      if (error) throw error;
      return data as Doc[];
    },
  });
  const doc = docs.data?.[0];

  useEffect(() => {
    if (!show || !doc) return;
    let alive = true;
    const keys = [doc.front_key, doc.back_key].filter(Boolean) as string[];
    Promise.all(keys.map(async (k) => [k, await loadImage(k)] as const))
      .then((pairs) => alive && setUrls(Object.fromEntries(pairs)))
      .catch((e) => toast(friendlyError(e), false));
    return () => { alive = false; };
  }, [show, doc?.id]);
  useEffect(() => () => Object.values(urls).forEach((u) => URL.revokeObjectURL(u)), [urls]);

  async function review(approve: boolean) {
    let reason: string | null = null;
    if (!approve) {
      reason = prompt('Why is this ID not accepted? The customer will see this.');
      if (!reason) return;
    }
    const { error } = await supabase().rpc('review_id_document', { p_doc: doc!.id, p_approve: approve, p_reason: reason });
    if (error) return toast(friendlyError(error), false);
    toast(approve ? 'ID verified' : 'ID rejected');
    qc.invalidateQueries();
  }

  if (docs.isLoading) return <p className="text-xs text-dim">Loading ID…</p>;
  if (!doc) return <p className="text-sm text-dim">No ID uploaded yet.</p>;

  return (
    <div className={compact ? '' : 'space-y-3'}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <b>{LABEL[doc.doc_type]}</b>
        {doc.number_last4 && <span className="font-mono text-dim">••••{doc.number_last4}</span>}
        <span className={doc.status === 'verified' ? 'badge-ok' : doc.status === 'pending' ? 'badge-warn' : 'badge-bad'}>{doc.status}</span>
        <button type="button" className="btn-outline btn-sm" onClick={() => setShow((s) => !s)}>{show ? 'Hide ID' : 'View ID'}</button>
      </div>
      {doc.status === 'rejected' && doc.reject_reason && <p className="text-xs text-bad mt-1">Rejected: {doc.reject_reason}</p>}
      {show && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {[doc.front_key, doc.back_key].filter(Boolean).map((k) => (
            <a key={k} href={urls[k!]} target="_blank" rel="noopener" className="block aspect-[3/2] rounded-lg overflow-hidden bg-soft border border-line">
              {urls[k!] ? <img src={urls[k!]} alt="ID document" className="size-full object-contain" /> : <span className="grid place-items-center size-full text-xs text-dim">Loading…</span>}
            </a>
          ))}
          <p className="col-span-2 text-[11px] text-dim">This view is recorded in the audit log.</p>
        </div>
      )}
      {doc.status === 'pending' && atLeast(me.role, 'staff') && (
        <div className="mt-3 flex gap-2">
          <button type="button" className="btn-primary btn-sm" onClick={() => review(true)}>✓ Verify ID</button>
          <button type="button" className="btn-ghost btn-sm text-bad" onClick={() => review(false)}>Reject ID</button>
        </div>
      )}
    </div>
  );
}
