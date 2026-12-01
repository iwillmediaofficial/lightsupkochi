import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, Empty, Modal, Toggle, useToast, inr } from '../ui';
import { toLocalInput } from '../../../lib/cart';

type Rule = {
  id: string; name: string; scope: 'all' | 'category' | 'product' | 'kit' | 'customer'; scope_id: string | null;
  kind: 'percent' | 'fixed'; value: number; min_hours: number; valid_from: string | null; valid_to: string | null;
  stackable: boolean; priority: number; is_active: boolean;
};
type Coupon = {
  id: string; code: string; kind: 'percent' | 'fixed'; value: number; min_amount: number; max_uses: number | null;
  used_count: number; valid_from: string | null; valid_to: string | null; is_active: boolean;
};

const toLocal = (iso: string | null) => (iso ? toLocalInput(new Date(iso)) : '');
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);
const durLabel = (h: number) => (h === 0 ? 'Any length' : h % 24 === 0 ? `${h / 24}+ days` : `${h}+ hours`);

export default function Pricing() {
  const [tab, setTab] = useState<'rules' | 'coupons'>('rules');
  return (
    <>
      <PageHeader title="Pricing rules & coupons" sub="Discounts are applied automatically when customers book. The best single rule applies, plus any “stackable” rules, then a coupon." />
      <div className="mb-5 inline-flex rounded-xl border border-line p-1 bg-surface" role="tablist">
        {(['rules', 'coupons'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`px-4 h-9 rounded-lg text-sm font-bold ${tab === t ? 'bg-ink text-bg' : 'text-dim'}`} onClick={() => setTab(t)}>
            {t === 'rules' ? 'Discount rules' : 'Coupon codes'}
          </button>
        ))}
      </div>
      {tab === 'rules' ? <Rules /> : <Coupons />}
    </>
  );
}

/* ------------------------------------------------------------------ rules */

function useTargets() {
  return useQuery({
    queryKey: ['rule-targets'],
    queryFn: async () => {
      const [c, p, k] = await Promise.all([
        supabase().from('categories').select('id, name').order('sort_order'),
        supabase().from('products').select('id, name').order('name'),
        supabase().from('kits').select('id, name').order('name'),
      ]);
      return { category: c.data ?? [], product: p.data ?? [], kit: k.data ?? [] } as Record<string, { id: string; name: string }[]>;
    },
  });
}

function Rules() {
  const qc = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<Rule> | null>(null);
  const targets = useTargets();
  const q = useQuery({
    queryKey: ['pricing-rules'],
    queryFn: async () => {
      const { data, error } = await supabase().from('pricing_rules').select('*').order('is_active', { ascending: false }).order('priority', { ascending: false }).order('created_at');
      if (error) throw error;
      return data as Rule[];
    },
  });
  const customers = useQuery({
    queryKey: ['rule-customers', q.data?.map((r) => r.scope_id).join()],
    enabled: !!q.data?.some((r) => r.scope === 'customer'),
    queryFn: async () => {
      const ids = q.data!.filter((r) => r.scope === 'customer').map((r) => r.scope_id!);
      const { data } = await supabase().from('profiles').select('id, full_name, email').in('id', ids);
      return Object.fromEntries((data ?? []).map((p) => [p.id, p.full_name ?? p.email]));
    },
  });

  const toggle = useMutation({
    mutationFn: async (r: Rule) => {
      const { error } = await supabase().from('pricing_rules').update({ is_active: !r.is_active }).eq('id', r.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pricing-rules'] }),
    onError: (e) => toast(friendlyError(e), false),
  });

  const target = (r: Rule) => {
    if (r.scope === 'all') return 'Everything';
    if (r.scope === 'customer') return `Customer: ${customers.data?.[r.scope_id!] ?? '…'}`;
    const n = targets.data?.[r.scope]?.find((x) => x.id === r.scope_id)?.name;
    return `${r.scope[0].toUpperCase() + r.scope.slice(1)}: ${n ?? '…'}`;
  };

  return (
    <>
      <div className="flex justify-between items-center mb-4">
        <p className="text-sm text-dim">Examples: “3+ days 10% off”, “Weekly 20% off”, “Onam offer: Lighting 15%”.</p>
        <button className="btn-primary" onClick={() => setEdit({ scope: 'all', kind: 'percent', min_hours: 72, is_active: true, stackable: false, priority: 0 })}>+ New rule</button>
      </div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data!.length ? <Empty>No discount rules yet.</Empty> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line"><tr>
              <th className="px-4 py-3">Rule</th><th className="px-4 py-3">Applies to</th><th className="px-4 py-3">Discount</th><th className="px-4 py-3">When</th><th className="px-4 py-3 text-center">Active</th><th className="px-4 py-3" />
            </tr></thead>
            <tbody className="divide-y divide-line">
              {q.data!.map((r) => (
                <tr key={r.id} className={r.is_active ? '' : 'opacity-50'}>
                  <td className="px-4 py-3 font-semibold">{r.name}{r.stackable && <span className="badge-dim ml-2">stackable</span>}</td>
                  <td className="px-4 py-3">{target(r)}</td>
                  <td className="px-4 py-3 font-semibold">{r.kind === 'percent' ? `${Number(r.value)}%` : `${inr(r.value)} per item`}</td>
                  <td className="px-4 py-3 text-dim">{durLabel(r.min_hours)}{(r.valid_from || r.valid_to) && <span className="block text-xs">{r.valid_from ? new Date(r.valid_from).toLocaleDateString('en-IN') : '…'} – {r.valid_to ? new Date(r.valid_to).toLocaleDateString('en-IN') : '…'}</span>}</td>
                  <td className="px-4 py-3 text-center"><input type="checkbox" className="size-4" checked={r.is_active} onChange={() => toggle.mutate(r)} aria-label={`Active: ${r.name}`} /></td>
                  <td className="px-4 py-3 text-right"><button className="btn-ghost btn-sm" onClick={() => setEdit(r)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <RuleForm rule={edit} targets={targets.data} onClose={() => setEdit(null)} />}
    </>
  );
}

function RuleForm({ rule, targets, onClose }: { rule: Partial<Rule>; targets?: Record<string, { id: string; name: string }[]>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [r, setR] = useState<Partial<Rule>>(rule);
  const [custQ, setCustQ] = useState('');
  const [custName, setCustName] = useState<string | null>(null);
  const set = (k: keyof Rule, v: unknown) => setR((x) => ({ ...x, [k]: v }));

  const custs = useQuery({
    queryKey: ['cust-search', custQ],
    enabled: r.scope === 'customer' && custQ.trim().length >= 3,
    queryFn: async () => {
      const s = custQ.trim().replace(/[%,()]/g, ' ');
      const { data } = await supabase().from('profiles').select('id, full_name, email, phone').eq('role', 'customer')
        .or(`full_name.ilike.%${s}%,email.ilike.%${s}%,phone.ilike.%${s}%`).limit(8);
      return data ?? [];
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!r.name?.trim()) throw new Error('Give the rule a name');
      if (!(Number(r.value) > 0)) throw new Error('Enter a discount value');
      if (r.kind === 'percent' && Number(r.value) > 100) throw new Error('Percent cannot be more than 100');
      if (r.scope !== 'all' && !r.scope_id) throw new Error('Choose what the rule applies to');
      const row = {
        name: r.name.trim(), scope: r.scope, scope_id: r.scope === 'all' ? null : r.scope_id, kind: r.kind, value: Number(r.value),
        min_hours: Number(r.min_hours ?? 0), valid_from: r.valid_from ?? null, valid_to: r.valid_to ?? null,
        stackable: !!r.stackable, priority: Number(r.priority ?? 0), is_active: r.is_active ?? true,
      };
      const res = r.id ? await supabase().from('pricing_rules').update(row).eq('id', r.id) : await supabase().from('pricing_rules').insert(row);
      if (res.error) throw res.error;
    },
    onSuccess: () => { toast('Rule saved'); qc.invalidateQueries({ queryKey: ['pricing-rules'] }); onClose(); },
    onError: (e) => toast(friendlyError(e), false),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await supabase().from('pricing_rules').delete().eq('id', r.id!);
      if (error) throw error;
    },
    onSuccess: () => { toast('Rule deleted'); qc.invalidateQueries({ queryKey: ['pricing-rules'] }); onClose(); },
  });

  return (
    <Modal title={r.id ? 'Edit rule' : 'New discount rule'} onClose={onClose} wide>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor="r-name">Name (customers see this)</label>
          <input id="r-name" className="input" value={r.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="3+ days 10% off" /></div>
        <div><label className="label" htmlFor="r-scope">Applies to</label>
          <select id="r-scope" className="input" value={r.scope} onChange={(e) => { set('scope', e.target.value); set('scope_id', null); }}>
            <option value="all">Everything</option><option value="category">A category</option><option value="product">A product</option><option value="kit">A kit</option><option value="customer">A customer</option>
          </select></div>
        <div>
          {r.scope === 'customer' ? (
            <>
              <label className="label" htmlFor="r-cust">Customer</label>
              {r.scope_id ? <div className="flex items-center gap-2 h-11"><b className="truncate">{custName ?? 'Selected customer'}</b><button className="btn-ghost btn-sm" onClick={() => set('scope_id', null)}>Change</button></div> : (
                <>
                  <input id="r-cust" className="input" placeholder="Search name, email or phone" value={custQ} onChange={(e) => setCustQ(e.target.value)} />
                  {custs.data && custs.data.length > 0 && (
                    <ul className="mt-1 card divide-y divide-line max-h-40 overflow-y-auto">
                      {custs.data.map((c) => <li key={c.id}><button className="w-full text-left px-3 py-2 text-sm hover:bg-soft" onClick={() => { set('scope_id', c.id); setCustName(c.full_name ?? c.email); }}>{c.full_name ?? '—'} <span className="text-dim">{c.email}</span></button></li>)}
                    </ul>
                  )}
                </>
              )}
            </>
          ) : r.scope !== 'all' && (
            <>
              <label className="label" htmlFor="r-target">Which one</label>
              <select id="r-target" className="input" value={r.scope_id ?? ''} onChange={(e) => set('scope_id', e.target.value || null)}>
                <option value="">Choose…</option>
                {targets?.[r.scope!]?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </>
          )}
        </div>
        <div><label className="label" htmlFor="r-kind">Discount type</label>
          <select id="r-kind" className="input" value={r.kind} onChange={(e) => set('kind', e.target.value)}><option value="percent">Percent off</option><option value="fixed">₹ off per item</option></select></div>
        <div><label className="label" htmlFor="r-val">{r.kind === 'percent' ? 'Percent' : 'Amount ₹'}</label>
          <input id="r-val" className="input" type="number" min={0} value={r.value ?? ''} onChange={(e) => set('value', e.target.value)} /></div>
        <div><label className="label" htmlFor="r-min">Minimum rental length</label>
          <select id="r-min" className="input" value={r.min_hours ?? 0} onChange={(e) => set('min_hours', Number(e.target.value))}>
            {[0, 12, 24, 48, 72, 120, 168, 336, 720].map((h) => <option key={h} value={h}>{durLabel(h)}</option>)}
          </select></div>
        <div><label className="label" htmlFor="r-pri">Priority (higher first)</label>
          <input id="r-pri" className="input" type="number" value={r.priority ?? 0} onChange={(e) => set('priority', e.target.value)} /></div>
        <div><label className="label" htmlFor="r-from">Valid from (optional)</label>
          <input id="r-from" className="input" type="datetime-local" value={toLocal(r.valid_from ?? null)} onChange={(e) => set('valid_from', fromLocal(e.target.value))} /></div>
        <div><label className="label" htmlFor="r-to">Valid until (optional)</label>
          <input id="r-to" className="input" type="datetime-local" value={toLocal(r.valid_to ?? null)} onChange={(e) => set('valid_to', fromLocal(e.target.value))} /></div>
        <div className="sm:col-span-2 flex flex-wrap gap-6">
          <Toggle checked={!!r.stackable} onChange={(v) => set('stackable', v)} label="Stackable (adds on top of the best rule)" />
          <Toggle checked={r.is_active ?? true} onChange={(v) => set('is_active', v)} label="Active" />
        </div>
      </div>
      <div className="mt-6 flex justify-between">
        {r.id ? <button className="btn-ghost text-bad" onClick={() => confirm('Delete this rule?') && remove.mutate()}>Delete</button> : <span />}
        <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Save rule</button>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- coupons */

function Coupons() {
  const qc = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<Coupon> | null>(null);
  const q = useQuery({
    queryKey: ['coupons'],
    queryFn: async () => {
      const { data, error } = await supabase().from('coupons').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      return data as Coupon[];
    },
  });

  const save = useMutation({
    mutationFn: async (c: Partial<Coupon>) => {
      const code = (c.code ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9-]{3,30}$/.test(code)) throw new Error('Code: 3–30 letters, numbers or dashes');
      if (!(Number(c.value) > 0)) throw new Error('Enter a discount value');
      const row = {
        code, kind: c.kind, value: Number(c.value), min_amount: Number(c.min_amount ?? 0),
        max_uses: c.max_uses ? Number(c.max_uses) : null, valid_from: c.valid_from ?? null, valid_to: c.valid_to ?? null, is_active: c.is_active ?? true,
      };
      const res = c.id ? await supabase().from('coupons').update(row).eq('id', c.id) : await supabase().from('coupons').insert(row);
      if (res.error) throw res.error;
    },
    onSuccess: () => { toast('Coupon saved'); qc.invalidateQueries({ queryKey: ['coupons'] }); setEdit(null); },
    onError: (e) => toast(/duplicate/i.test(friendlyError(e)) ? 'That code already exists' : friendlyError(e), false),
  });

  const c = edit;
  const set = (k: keyof Coupon, v: unknown) => setEdit((x) => ({ ...x, [k]: v }));

  return (
    <>
      <div className="flex justify-between items-center mb-4">
        <p className="text-sm text-dim">Codes customers type at checkout, e.g. WELCOME10.</p>
        <button className="btn-primary" onClick={() => setEdit({ kind: 'percent', is_active: true, min_amount: 0 })}>+ New coupon</button>
      </div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data!.length ? <Empty>No coupons yet.</Empty> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line"><tr>
              <th className="px-4 py-3">Code</th><th className="px-4 py-3">Discount</th><th className="px-4 py-3">Min booking</th><th className="px-4 py-3">Used</th><th className="px-4 py-3">Valid</th><th className="px-4 py-3" />
            </tr></thead>
            <tbody className="divide-y divide-line">
              {q.data!.map((k) => (
                <tr key={k.id} className={k.is_active ? '' : 'opacity-50'}>
                  <td className="px-4 py-3 font-mono font-bold">{k.code}</td>
                  <td className="px-4 py-3">{k.kind === 'percent' ? `${Number(k.value)}%` : inr(k.value)}</td>
                  <td className="px-4 py-3">{Number(k.min_amount) ? inr(k.min_amount) : '—'}</td>
                  <td className="px-4 py-3">{k.used_count}{k.max_uses ? ` / ${k.max_uses}` : ''}</td>
                  <td className="px-4 py-3 text-dim text-xs">{k.valid_to ? `until ${new Date(k.valid_to).toLocaleDateString('en-IN')}` : 'no expiry'}</td>
                  <td className="px-4 py-3 text-right"><button className="btn-ghost btn-sm" onClick={() => setEdit(k)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {c && (
        <Modal title={c.id ? `Edit ${c.code}` : 'New coupon'} onClose={() => setEdit(null)}>
          <div className="grid gap-4 grid-cols-2">
            <div className="col-span-2"><label className="label" htmlFor="c-code">Code</label>
              <input id="c-code" className="input font-mono uppercase" value={c.code ?? ''} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="WELCOME10" /></div>
            <div><label className="label" htmlFor="c-kind">Type</label>
              <select id="c-kind" className="input" value={c.kind} onChange={(e) => set('kind', e.target.value)}><option value="percent">Percent</option><option value="fixed">₹ off booking</option></select></div>
            <div><label className="label" htmlFor="c-val">{c.kind === 'percent' ? 'Percent' : 'Amount ₹'}</label>
              <input id="c-val" className="input" type="number" min={0} value={c.value ?? ''} onChange={(e) => set('value', e.target.value)} /></div>
            <div><label className="label" htmlFor="c-min">Min booking ₹</label>
              <input id="c-min" className="input" type="number" min={0} value={c.min_amount ?? 0} onChange={(e) => set('min_amount', e.target.value)} /></div>
            <div><label className="label" htmlFor="c-max">Max uses</label>
              <input id="c-max" className="input" type="number" min={1} value={c.max_uses ?? ''} placeholder="Unlimited" onChange={(e) => set('max_uses', e.target.value)} /></div>
            <div className="col-span-2"><label className="label" htmlFor="c-to">Expires (optional)</label>
              <input id="c-to" className="input" type="datetime-local" value={toLocal(c.valid_to ?? null)} onChange={(e) => set('valid_to', fromLocal(e.target.value))} /></div>
            <div className="col-span-2"><Toggle checked={c.is_active ?? true} onChange={(v) => set('is_active', v)} label="Active" /></div>
          </div>
          <button className="btn-primary w-full mt-6" disabled={save.isPending} onClick={() => save.mutate(c)}>Save coupon</button>
        </Modal>
      )}
    </>
  );
}
