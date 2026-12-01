import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError, type Me } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, useToast, fmtDateTime } from '../ui';
import { deleteIdDocuments } from '../../../lib/kyc';

type Setting = { key: string; value: unknown; description: string | null; is_public: boolean; updated_at: string };

const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Shop', keys: ['shop', 'slip_terms'] },
  { title: 'Pricing & booking', keys: ['min_booking_hours', 'default_hourly_divisor', 'cap_extra_hours_at_day_rate', 'hour_rounding_minutes', 'buffer_minutes', 'max_pending_bookings'] },
  { title: 'Late returns & extensions', keys: ['late_grace_minutes', 'late_penalty_fixed', 'extension_cutoff_minutes'] },
  { title: 'Staff', keys: ['staff_can_approve'] },
  { title: 'Email', keys: ['email_test_mode', 'email_test_inbox', 'notify_email', 'email_from', 'email_daily_limit', 'site_url'] },
  { title: 'Privacy', keys: ['id_retention_months'] },
];

const LABELS: Record<string, string> = {
  shop: 'Shop details',
  slip_terms: 'Rental slip terms',
  min_booking_hours: 'Minimum booking (hours)',
  default_hourly_divisor: 'Default hourly divisor',
  cap_extra_hours_at_day_rate: 'Cap extra hours at one day rate',
  hour_rounding_minutes: 'Hour rounding (minutes)',
  buffer_minutes: 'Buffer between rentals (minutes)',
  max_pending_bookings: 'Max pending bookings per customer',
  late_grace_minutes: 'Late grace period (minutes)',
  late_penalty_fixed: 'Fixed late penalty (₹)',
  extension_cutoff_minutes: 'Extension request cut-off (minutes before due)',
  staff_can_approve: 'Staff can approve bookings',
  email_test_mode: 'Email test mode',
  email_daily_limit: 'Daily email limit',
  email_test_inbox: 'Test inbox',
  notify_email: 'Shop notification email',
  email_from: 'Sender (From)',
  site_url: 'Website address (for email links)',
  id_retention_months: 'Keep ID documents of inactive accounts (months)',
};

export default function Settings({ me }: { me: Me }) {
  const canEdit = me.role === 'owner';
  const q = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const { data, error } = await supabase().from('settings').select('key, value, description, is_public, updated_at');
      if (error) throw error;
      return Object.fromEntries((data as Setting[]).map((s) => [s.key, s]));
    },
  });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const all = q.data!;

  return (
    <>
      <PageHeader title="Settings" sub={canEdit ? 'Changes apply immediately and are recorded in the audit log.' : 'Only the owner can change settings.'} />
      <div className="space-y-8">
        {canEdit && <EmailPanel testMode={all.email_test_mode?.value === true} inbox={String(all.email_test_inbox?.value ?? '')} />}
        {canEdit && <PrivacyPanel months={Number(all.id_retention_months?.value ?? 24)} />}
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h2 className="text-sm font-extrabold uppercase tracking-[0.12em] text-dim mb-3">{g.title}</h2>
            <div className="card divide-y divide-line">
              {g.keys.filter((k) => all[k]).map((k) => <SettingRow key={k} s={all[k]} canEdit={canEdit} />)}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function SettingRow({ s, canEdit }: { s: Setting; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<unknown>(s.value);
  const dirty = JSON.stringify(draft) !== JSON.stringify(s.value);

  const save = useMutation({
    mutationFn: async () => {
      const { data: u } = await supabase().auth.getUser();
      const { error } = await supabase().from('settings').update({ value: draft, updated_by: u.user?.id, updated_at: new Date().toISOString() }).eq('key', s.key);
      if (error) throw error;
    },
    onSuccess: () => { toast('Saved'); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => toast(friendlyError(e), false),
  });

  const v = draft;
  let editor;
  if (typeof v === 'boolean') {
    editor = (
      <button type="button" role="switch" aria-checked={v} disabled={!canEdit} onClick={() => setDraft(!v)}
        className={`relative h-7 w-12 rounded-full transition-colors ${v ? 'bg-brand' : 'bg-line'} disabled:opacity-60`}>
        <span className={`absolute top-1 size-5 rounded-full bg-white shadow transition-all ${v ? 'left-6' : 'left-1'}`} />
      </button>
    );
  } else if (typeof v === 'number') {
    editor = <input className="input w-32" type="number" min={0} value={v} disabled={!canEdit} onChange={(e) => setDraft(Number(e.target.value))} />;
  } else if (typeof v === 'string') {
    editor = <textarea className="input w-full min-h-24" value={v} disabled={!canEdit} onChange={(e) => setDraft(e.target.value)} />;
  } else if (v && typeof v === 'object') {
    const o = v as Record<string, string>;
    editor = (
      <div className="grid gap-3 sm:grid-cols-2 w-full">
        {Object.keys(o).map((k) => (
          <div key={k} className={k === 'address' ? 'sm:col-span-2' : ''}>
            <label className="label">{k.replace('_', ' ')}</label>
            <input className="input" value={o[k] ?? ''} disabled={!canEdit} onChange={(e) => setDraft({ ...o, [k]: e.target.value })} />
          </div>
        ))}
      </div>
    );
  }

  const wide = typeof v === 'string' || (v && typeof v === 'object');
  return (
    <div className={`p-5 flex gap-4 ${wide ? 'flex-col' : 'items-center justify-between flex-wrap'}`}>
      <div className="min-w-0 max-w-xl">
        <p className="font-semibold">{LABELS[s.key] ?? s.key}</p>
        {s.description && <p className="text-xs text-dim mt-0.5">{s.description}</p>}
      </div>
      <div className={`flex items-center gap-3 ${wide ? 'w-full flex-col items-stretch' : ''}`}>
        {editor}
        {canEdit && dirty && (
          <div className="flex gap-2">
            <button className="btn-primary btn-sm" onClick={() => save.mutate()} disabled={save.isPending}>Save</button>
            <button className="btn-ghost btn-sm" onClick={() => setDraft(s.value)}>Cancel</button>
          </div>
        )}
      </div>
    </div>
  );
}

type Mail = { id: number; to_email: string; sent_to: string | null; template: string; subject: string | null; status: string; error: string | null; created_at: string };
const MAIL_BADGE: Record<string, string> = { sent: 'badge-ok', sending: 'badge-warn', queued: 'badge-dim', failed: 'badge-bad', skipped_quota: 'badge-bad', expired: 'badge-dim' };

function EmailPanel({ testMode, inbox }: { testMode: boolean; inbox: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const log = useQuery({
    queryKey: ['email-log'],
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data, error } = await supabase().from('email_log').select('id, to_email, sent_to, template, subject, status, error, created_at').order('id', { ascending: false }).limit(25);
      if (error) throw error;
      return data as Mail[];
    },
  });
  const test = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase().rpc('send_test_email');
      if (error) throw error;
      return data as string;
    },
    onSuccess: (to) => { toast(`Test email sent to ${to}. Check the inbox (and spam) in a minute.`); setTimeout(() => qc.invalidateQueries({ queryKey: ['email-log'] }), 4000); },
    onError: (e) => toast(/NO_KEY/.test(friendlyError(e)) ? 'Add the Resend API key to Supabase Vault first (see the steps above).' : friendlyError(e), false),
  });
  const today = (log.data ?? []).filter((m) => ['sent', 'sending'].includes(m.status) && new Date(m.created_at).toDateString() === new Date().toDateString()).length;
  const failed = (log.data ?? []).filter((m) => m.status === 'failed').length;

  return (
    <section>
      <h2 className="text-sm font-extrabold uppercase tracking-[0.12em] text-dim mb-3">Email delivery</h2>
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className={testMode ? 'badge-warn' : 'badge-ok'}>{testMode ? `Test mode: everything goes to ${inbox || '(set a test inbox)'}` : 'Live: customers receive emails'}</span>
          <span className="text-xs text-dim">{today} sent today (recent) · {failed} failed in the last 25</span>
          <button className="btn-dark btn-sm ml-auto" disabled={test.isPending} onClick={() => test.mutate()}>{test.isPending ? 'Sending…' : 'Send test email'}</button>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">How email is set up</summary>
          <ol className="mt-2 list-decimal pl-5 space-y-1 text-dim">
            <li>The Resend API key is stored in Supabase Vault as <code>resend_api_key</code>, never in this app.</li>
            <li>While testing, Resend only delivers to your Resend account email: set it as the test inbox.</li>
            <li>At launch: verify your domain in Resend, set the sender to e.g. <code>Lights Up Kochi &lt;bookings@yourdomain&gt;</code>, then turn test mode off.</li>
          </ol>
        </details>
        {log.isLoading ? <Loading /> : !log.data?.length ? <p className="text-sm text-dim">No emails yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line"><tr><th className="py-2 pr-3">When</th><th className="py-2 pr-3">To</th><th className="py-2 pr-3">Subject</th><th className="py-2">Status</th></tr></thead>
              <tbody className="divide-y divide-line">
                {log.data.map((m) => (
                  <tr key={m.id} className="align-top">
                    <td className="py-2 pr-3 whitespace-nowrap text-dim">{fmtDateTime(m.created_at)}</td>
                    <td className="py-2 pr-3">{m.to_email}{m.sent_to && m.sent_to !== m.to_email && <span className="block text-xs text-dim">→ {m.sent_to} (test)</span>}</td>
                    <td className="py-2 pr-3">{m.subject}</td>
                    <td className="py-2"><span className={MAIL_BADGE[m.status] ?? 'badge-dim'}>{m.status.replace('_', ' ')}</span>{m.error && <span className="block text-xs text-bad max-w-xs truncate" title={m.error}>{m.error}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

type Cand = { doc_id: string; user_id: string; full_name: string | null; phone: string | null; last_activity: string; front_key: string; back_key: string | null };

function PrivacyPanel({ months }: { months: number }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['id-retention'],
    queryFn: async () => {
      const { data, error } = await supabase().rpc('id_retention_candidates');
      if (error) throw error;
      return data as Cand[];
    },
  });
  async function purge() {
    const list = q.data ?? [];
    if (!list.length || !confirm(`Permanently delete ${list.length} ID document(s)? The photos cannot be recovered. Customers will be asked for an ID again if they book.`)) return;
    try {
      setBusy('Deleting…');
      const n = await deleteIdDocuments(list.map((c) => ({ id: c.doc_id, front_key: c.front_key, back_key: c.back_key })), (d) => setBusy(`Deleting ${d} of ${list.length}…`));
      toast(`${n} ID document(s) deleted`);
      qc.invalidateQueries();
    } catch (e) {
      toast(friendlyError(e), false);
    } finally {
      setBusy(null);
    }
  }
  return (
    <section>
      <h2 className="text-sm font-extrabold uppercase tracking-[0.12em] text-dim mb-3">Privacy: ID documents</h2>
      <div className="card p-5 flex flex-wrap items-center gap-4">
        <div className="flex-1 min-w-[240px] text-sm">
          <p>IDs of customers with no activity for <b>{months} months</b> should be deleted (change the period below under Privacy).</p>
          <p className="mt-1 text-dim">{q.isLoading ? 'Checking…' : q.data?.length ? `${q.data.length} ID document(s) are past the limit.` : 'Nothing to delete right now.'}</p>
        </div>
        <button className="btn-danger btn-sm" disabled={!q.data?.length || !!busy} onClick={purge}>{busy ?? `Delete ${q.data?.length ?? 0} expired IDs`}</button>
      </div>
    </section>
  );
}
