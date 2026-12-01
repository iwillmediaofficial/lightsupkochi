import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError, type Me } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, useToast } from '../ui';

type Setting = { key: string; value: unknown; description: string | null; is_public: boolean; updated_at: string };

const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Shop', keys: ['shop', 'slip_terms'] },
  { title: 'Pricing & booking', keys: ['min_booking_hours', 'default_hourly_divisor', 'cap_extra_hours_at_day_rate', 'hour_rounding_minutes', 'buffer_minutes', 'max_pending_bookings'] },
  { title: 'Late returns & extensions', keys: ['late_grace_minutes', 'late_penalty_fixed', 'extension_cutoff_minutes'] },
  { title: 'Staff & email', keys: ['staff_can_approve', 'email_test_mode', 'email_daily_limit'] },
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
