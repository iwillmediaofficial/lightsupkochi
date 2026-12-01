import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, atLeast, friendlyError, type Me } from '../../../lib/supabase';
import { imageUrl } from '../../../lib/catalog';
import { api } from '../../../lib/api';
import { productVariants, randomId, slugify, SIZES } from '../../../lib/images';
import { PageHeader, Loading, ErrorBox, Empty, useToast, Toggle, inr } from '../ui';

type KitRow = { id: string; slug: string; name: string; day_rate: number; is_published: boolean; image_key: string | null; image_url: string | null; kit_items: { qty: number }[] };

export default function Kits({ me, sub }: { me: Me; sub: string }) {
  if (sub) return <KitEditor me={me} id={sub === 'new' ? null : sub} />;
  return <KitList me={me} />;
}

function KitList({ me }: { me: Me }) {
  const canEdit = atLeast(me.role, 'manager');
  const q = useQuery({
    queryKey: ['kits'],
    queryFn: async () => {
      const { data, error } = await supabase().from('kits').select('id, slug, name, day_rate, is_published, image_key, image_url, kit_items(qty)').order('sort_order').order('name');
      if (error) throw error;
      return data as KitRow[];
    },
  });
  return (
    <>
      <PageHeader title="Kits" sub="Bundles of products with one price. A kit is available only when every item in it is free."
        actions={canEdit && <a href="#/kits/new" className="btn-primary">+ New kit</a>} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data!.length ? <Empty>No kits yet. Create one like “Wedding Kit” or “Interview Kit”.</Empty> : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data!.map((k) => (
            <li key={k.id}>
              <a href={`#/kits/${k.id}`} className="card flex gap-4 p-4 hover:border-ink">
                <span className="size-20 rounded-xl overflow-hidden bg-soft shrink-0">
                  {imageUrl({ key: k.image_key, url: k.image_url }, 400) && <img src={imageUrl({ key: k.image_key, url: k.image_url }, 400)!} alt="" className="size-full object-cover" />}
                </span>
                <span className="min-w-0">
                  <span className="block font-bold">{k.name}</span>
                  <span className="block text-sm text-dim">{k.kit_items.reduce((s, i) => s + i.qty, 0)} items · {inr(k.day_rate)}/day</span>
                  <span className={`mt-2 ${k.is_published ? 'badge-ok' : 'badge-dim'}`}>{k.is_published ? 'Published' : 'Hidden'}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type Item = { product_id: string; qty: number; name: string; day_rate: number };

function KitEditor({ me, id }: { me: Me; id: string | null }) {
  const canEdit = atLeast(me.role, 'manager');
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: '', slug: '', short_description: '', description: '', day_rate: '', hourly_rate: '', deposit: '0', min_hours: '', is_published: false, image_key: null as string | null, image_url: null as string | null });
  const [items, setItems] = useState<Item[]>([]);
  const [pick, setPick] = useState('');
  const [uploading, setUploading] = useState(false);

  const products = useQuery({
    queryKey: ['products-min'],
    queryFn: async () => {
      const { data, error } = await supabase().from('products').select('id, name, day_rate').order('name');
      if (error) throw error;
      return data as { id: string; name: string; day_rate: number }[];
    },
  });

  const kit = useQuery({
    queryKey: ['kit', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase().from('kits').select('*, kit_items(product_id, qty, products(name, day_rate))').eq('id', id!).single();
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    const k = kit.data;
    if (!k) return;
    setF({
      name: k.name, slug: k.slug, short_description: k.short_description ?? '', description: k.description ?? '',
      day_rate: String(k.day_rate), hourly_rate: k.hourly_rate == null ? '' : String(k.hourly_rate), deposit: String(k.deposit),
      min_hours: k.min_hours == null ? '' : String(k.min_hours), is_published: k.is_published, image_key: k.image_key, image_url: k.image_url,
    });
    setItems((k.kit_items as { product_id: string; qty: number; products: { name: string; day_rate: number } }[]).map((i) => ({ product_id: i.product_id, qty: i.qty, name: i.products.name, day_rate: i.products.day_rate })));
  }, [kit.data]);

  const value = useMemo(() => items.reduce((s, i) => s + i.day_rate * i.qty, 0), [items]);
  const set = (k: keyof typeof f, v: unknown) => setF((x) => ({ ...x, [k]: v }));

  const save = useMutation({
    mutationFn: async () => {
      if (!f.name.trim()) throw new Error('Name is required');
      if (!items.length) throw new Error('Add at least one product');
      if (f.day_rate === '') throw new Error('Enter a day rate');
      const row = {
        name: f.name.trim(), slug: f.slug || slugify(f.name), short_description: f.short_description || null, description: f.description || null,
        day_rate: Number(f.day_rate), hourly_rate: f.hourly_rate === '' ? null : Number(f.hourly_rate), deposit: Number(f.deposit || 0),
        min_hours: f.min_hours === '' ? null : Number(f.min_hours), is_published: f.is_published, image_key: f.image_key, image_url: f.image_url,
      };
      let kitId = id;
      if (kitId) {
        const { error } = await supabase().from('kits').update(row).eq('id', kitId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase().from('kits').insert(row).select('id').single();
        if (error) throw error;
        kitId = data.id;
      }
      const { error: dErr } = await supabase().from('kit_items').delete().eq('kit_id', kitId!);
      if (dErr) throw dErr;
      const { error: iErr } = await supabase().from('kit_items').insert(items.map((i) => ({ kit_id: kitId, product_id: i.product_id, qty: i.qty })));
      if (iErr) throw iErr;
      return kitId!;
    },
    onSuccess: (kitId) => { toast('Kit saved'); qc.invalidateQueries({ queryKey: ['kits'] }); qc.invalidateQueries({ queryKey: ['kit', kitId] }); if (!id) location.hash = `#/kits/${kitId}`; },
    onError: (e) => toast(/duplicate/i.test(friendlyError(e)) ? 'Another kit already uses this slug' : friendlyError(e), false),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await supabase().from('kits').delete().eq('id', id!);
      if (error) throw error;
      if (f.image_key) await api(`/media?base=${encodeURIComponent(f.image_key)}`, { method: 'DELETE' }).catch(() => null);
    },
    onSuccess: () => { toast('Kit deleted'); qc.invalidateQueries({ queryKey: ['kits'] }); location.hash = '#/kits'; },
    onError: (e) => toast(/foreign key|violates/i.test(friendlyError(e)) ? 'This kit has bookings. Hide it instead.' : friendlyError(e), false),
  });

  async function uploadCover(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const v = await productVariants(file);
      const base = `kits/${slugify(f.slug || f.name || 'kit') || 'kit'}/${randomId(12)}`;
      for (const s of SIZES) await api(`/media/upload?base=${encodeURIComponent(base)}&size=${s}`, { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: v.blobs[s] });
      if (f.image_key) api(`/media?base=${encodeURIComponent(f.image_key)}`, { method: 'DELETE' }).catch(() => null);
      setF((x) => ({ ...x, image_key: base, image_url: null }));
      toast('Cover uploaded. Save the kit to keep it.');
    } catch (e) {
      toast(friendlyError(e), false);
    } finally {
      setUploading(false);
    }
  }

  if (id && kit.isLoading) return <Loading />;
  if (id && kit.error) return <ErrorBox error={kit.error} />;
  const dis = !canEdit;
  const cover = imageUrl({ key: f.image_key, url: f.image_url }, 800);

  return (
    <>
      <a href="#/kits" className="text-sm text-dim hover:text-ink">← All kits</a>
      <PageHeader title={id ? f.name || 'Kit' : 'New kit'} actions={canEdit && <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save kit'}</button>} />
      <div className="grid gap-6 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-6">
          <section className="card p-6 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><label className="label" htmlFor="k-name">Name</label>
              <input id="k-name" className="input" value={f.name} disabled={dis} onChange={(e) => { set('name', e.target.value); if (!id) set('slug', slugify(e.target.value)); }} /></div>
            <div><label className="label" htmlFor="k-slug">URL slug</label><input id="k-slug" className="input font-mono text-sm" value={f.slug} disabled={dis} onChange={(e) => set('slug', slugify(e.target.value))} /></div>
            <div><label className="label" htmlFor="k-short">Short description</label><input id="k-short" className="input" value={f.short_description} disabled={dis} onChange={(e) => set('short_description', e.target.value)} /></div>
            <div className="sm:col-span-2"><label className="label" htmlFor="k-desc">Description</label><textarea id="k-desc" className="input min-h-24" value={f.description} disabled={dis} onChange={(e) => set('description', e.target.value)} /></div>
          </section>

          <section className="card p-6">
            <h2 className="font-bold">Items in this kit</h2>
            {canEdit && (
              <div className="mt-3 flex gap-2">
                <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Product to add">
                  <option value="">Choose a product…</option>
                  {products.data?.filter((p) => !items.some((i) => i.product_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button className="btn-dark shrink-0" disabled={!pick} onClick={() => {
                  const p = products.data!.find((x) => x.id === pick)!;
                  setItems((x) => [...x, { product_id: p.id, qty: 1, name: p.name, day_rate: p.day_rate }]);
                  setPick('');
                }}>Add</button>
              </div>
            )}
            {!items.length ? <p className="mt-4 text-sm text-dim">No items yet.</p> : (
              <ul className="mt-4 divide-y divide-line">
                {items.map((i) => (
                  <li key={i.product_id} className="py-2.5 flex items-center gap-3">
                    <span className="flex-1 font-semibold">{i.name}<span className="block text-xs text-dim font-normal">{inr(i.day_rate)}/day alone</span></span>
                    <input className="input h-9 w-20" type="number" min={1} value={i.qty} disabled={dis} aria-label="Quantity"
                      onChange={(e) => setItems((x) => x.map((y) => (y.product_id === i.product_id ? { ...y, qty: Math.max(1, Number(e.target.value) || 1) } : y)))} />
                    {canEdit && <button className="btn-ghost btn-sm" onClick={() => setItems((x) => x.filter((y) => y.product_id !== i.product_id))}>✕</button>}
                  </li>
                ))}
              </ul>
            )}
            {items.length > 0 && <p className="mt-3 text-sm text-dim">Renting separately: <b className="text-ink">{inr(value)}</b>/day</p>}
          </section>
        </div>

        <aside className="space-y-6 xl:sticky xl:top-6">
          <section className="card p-6 space-y-3">
            <h2 className="font-bold">Cover photo</h2>
            <div className="aspect-[4/3] rounded-xl overflow-hidden bg-soft grid place-items-center text-xs text-dim">
              {cover ? <img src={cover} alt="" className="size-full object-cover" /> : 'Uses the first item\'s photo if empty'}
            </div>
            {canEdit && (
              <label className={`btn-outline btn-sm w-full cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
                {uploading ? 'Uploading…' : 'Upload cover'}
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => { uploadCover(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            )}
          </section>
          <section className="card p-6 space-y-3">
            <h2 className="font-bold">Kit pricing</h2>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label" htmlFor="k-day">Day rate ₹</label><input id="k-day" className="input" type="number" min={0} value={f.day_rate} disabled={dis} onChange={(e) => set('day_rate', e.target.value)} /></div>
              <div><label className="label" htmlFor="k-hour">Hourly ₹</label><input id="k-hour" className="input" type="number" min={0} value={f.hourly_rate} disabled={dis} placeholder="auto" onChange={(e) => set('hourly_rate', e.target.value)} /></div>
              <div><label className="label" htmlFor="k-dep">Deposit ₹</label><input id="k-dep" className="input" type="number" min={0} value={f.deposit} disabled={dis} onChange={(e) => set('deposit', e.target.value)} /></div>
              <div><label className="label" htmlFor="k-min">Min hours</label><input id="k-min" className="input" type="number" min={1} value={f.min_hours} disabled={dis} placeholder="default" onChange={(e) => set('min_hours', e.target.value)} /></div>
            </div>
            {value > 0 && Number(f.day_rate) > 0 && (
              <p className="text-sm">{Number(f.day_rate) < value ? <span className="text-ok font-semibold">Customers save {inr(value - Number(f.day_rate))}/day</span> : <span className="text-warn">Kit costs more than renting separately</span>}</p>
            )}
            <Toggle checked={f.is_published} disabled={dis} onChange={(v) => set('is_published', v)} label="Published on website" />
          </section>
          {id && canEdit && <button className="btn-ghost text-bad w-full" onClick={() => confirm('Delete this kit?') && remove.mutate()}>Delete kit</button>}
        </aside>
      </div>
    </>
  );
}
