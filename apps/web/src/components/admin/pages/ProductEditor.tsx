import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, atLeast, friendlyError, type Me } from '../../../lib/supabase';
import { imageUrl } from '../../../lib/catalog';
import { estimate } from '../../../lib/pricing';
import { api } from '../../../lib/api';
import { productVariants, randomId, slugify, SIZES } from '../../../lib/images';
import { PageHeader, Loading, ErrorBox, useToast, Toggle, Modal, inr, ImageSizeInfo } from '../ui';

type Form = {
  name: string; slug: string; category_id: string; brand: string; short_description: string; description: string;
  day_rate: string; hourly_rate: string; deposit: string; min_hours: string; tags: string;
  is_published: boolean; is_featured: boolean; specs: [string, string][];
};
type Image = { id: string; key: string | null; url: string | null; alt: string | null; sort_order: number };
type Unit = { id: string; asset_tag: string; serial_no: string | null; status: string; condition: string; notes: string | null; purchase_date: string | null };

const EMPTY: Form = {
  name: '', slug: '', category_id: '', brand: '', short_description: '', description: '',
  day_rate: '', hourly_rate: '', deposit: '0', min_hours: '', tags: '', is_published: false, is_featured: false, specs: [],
};

export default function ProductEditor({ me, id }: { me: Me; id: string | null }) {
  const canEdit = atLeast(me.role, 'manager');
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<Form>(EMPTY);
  const [slugTouched, setSlugTouched] = useState(false);

  const settings = useQuery({
    queryKey: ['pricing-settings'],
    queryFn: async () => {
      const { data } = await supabase().from('settings').select('key, value').in('key', ['default_hourly_divisor', 'min_booking_hours']);
      const m = Object.fromEntries((data ?? []).map((s) => [s.key, Number(s.value)]));
      return { divisor: m.default_hourly_divisor || 10, minHours: m.min_booking_hours || 4 };
    },
  });

  const cats = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const { data, error } = await supabase().from('categories').select('id, name, slug').order('sort_order');
      if (error) throw error;
      return data;
    },
  });

  const product = useQuery({
    queryKey: ['product', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase().from('products').select('*').eq('id', id!).single();
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    const p = product.data;
    if (!p) return;
    setSlugTouched(true);
    setF({
      name: p.name, slug: p.slug, category_id: p.category_id ?? '', brand: p.brand ?? '',
      short_description: p.short_description ?? '', description: p.description ?? '',
      day_rate: String(p.day_rate), hourly_rate: p.hourly_rate == null ? '' : String(p.hourly_rate),
      deposit: String(p.deposit), min_hours: p.min_hours == null ? '' : String(p.min_hours),
      tags: (p.tags ?? []).join(', '), is_published: p.is_published, is_featured: p.is_featured,
      specs: Object.entries((p.specs ?? {}) as Record<string, string>),
    });
  }, [product.data]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  // specifications are saved as label -> value, so each label must be unique and every value needs a label
  const specProblems = specIssues(f.specs);

  const save = useMutation({
    mutationFn: async () => {
      const day = Number(f.day_rate);
      if (!f.name.trim()) throw new Error('Name is required');
      if (!f.slug.match(/^[a-z0-9]+(-[a-z0-9]+)*$/)) throw new Error('Slug can only use a–z, 0–9 and dashes');
      if (!(day >= 0) || f.day_rate === '') throw new Error('Enter a day rate');
      if (specProblems.message) throw new Error(specProblems.message);
      const row = {
        name: f.name.trim(), slug: f.slug, category_id: f.category_id || null, brand: f.brand.trim() || null,
        short_description: f.short_description.trim() || null, description: f.description.trim() || null,
        day_rate: day, hourly_rate: f.hourly_rate === '' ? null : Number(f.hourly_rate),
        deposit: Number(f.deposit || 0), min_hours: f.min_hours === '' ? null : Number(f.min_hours),
        tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
        is_published: f.is_published, is_featured: f.is_featured,
        specs: Object.fromEntries(f.specs.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v.trim()])),
      };
      if (id) {
        const { error } = await supabase().from('products').update(row).eq('id', id);
        if (error) throw error;
        return id;
      }
      const { data, error } = await supabase().from('products').insert(row).select('id').single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: (newId) => {
      toast('Product saved');
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['product', newId] });
      if (!id) location.hash = `#/products/${newId}`;
    },
    onError: (e) => {
      const m = friendlyError(e);
      toast(/duplicate key.*slug/i.test(m) ? 'Another product already uses this slug' : m, false);
    },
  });

  const remove = useMutation({
    mutationFn: async () => {
      const { data: imgs } = await supabase().from('product_images').select('key').eq('product_id', id!);
      const { error } = await supabase().from('products').delete().eq('id', id!);
      if (error) throw error;
      await Promise.all((imgs ?? []).filter((i) => i.key).map((i) => api(`/media?base=${encodeURIComponent(i.key!)}`, { method: 'DELETE' }).catch(() => null)));
    },
    onSuccess: () => { toast('Product deleted'); qc.invalidateQueries({ queryKey: ['products'] }); location.hash = '#/products'; },
    onError: (e) => {
      const m = friendlyError(e);
      toast(/foreign key|violates/i.test(m) ? 'This product is used in a kit or booking. Hide it instead of deleting.' : m, false);
    },
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    save.mutate();
  }

  if (id && product.isLoading) return <Loading />;
  if (id && product.error) return <ErrorBox error={product.error} />;

  const day = Number(f.day_rate) || 0;
  const hourly = f.hourly_rate !== '' ? Number(f.hourly_rate) : Math.round(day / (settings.data?.divisor ?? 10));
  const disabled = !canEdit;

  return (
    <>
      <a href="#/products" className="text-sm text-dim hover:text-ink">← All products</a>
      <PageHeader
        title={id ? f.name || 'Product' : 'New product'}
        sub={id ? `/product/${f.slug}` : 'Fill in the details, save, then add photos and units.'}
        actions={
          <>
            {id && f.is_published && <a className="btn-outline" href={`/product/${f.slug}`} target="_blank" rel="noopener">View on site ↗</a>}
            {canEdit && <button form="product-form" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>}
          </>
        }
      />

      <form id="product-form" onSubmit={onSubmit} className="grid gap-6 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-6">
          <section className="card p-6 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="name">Name</label>
              <input id="name" className="input" value={f.name} disabled={disabled} required
                onChange={(e) => { set('name', e.target.value); if (!slugTouched) set('slug', slugify(e.target.value)); }} />
            </div>
            <div>
              <label className="label" htmlFor="slug">URL slug</label>
              <input id="slug" className="input font-mono text-sm" value={f.slug} disabled={disabled}
                onChange={(e) => { setSlugTouched(true); set('slug', slugify(e.target.value)); }} />
            </div>
            <div>
              <label className="label" htmlFor="brand">Brand</label>
              <input id="brand" className="input" value={f.brand} disabled={disabled} onChange={(e) => set('brand', e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="cat">Category</label>
              <select id="cat" className="input" value={f.category_id} disabled={disabled} onChange={(e) => set('category_id', e.target.value)}>
                <option value="">— None —</option>
                {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="tags">Tags (comma separated)</label>
              <input id="tags" className="input" value={f.tags} disabled={disabled} placeholder="sony e-mount, 4k" onChange={(e) => set('tags', e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="short">Short description (shown on cards)</label>
              <input id="short" className="input" maxLength={140} value={f.short_description} disabled={disabled} onChange={(e) => set('short_description', e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="desc">Full description</label>
              <textarea id="desc" className="input min-h-32" value={f.description} disabled={disabled} onChange={(e) => set('description', e.target.value)} />
            </div>
          </section>

          <section className="card p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-bold">Specifications</h2>
              {canEdit && <button type="button" className="btn-outline btn-sm" onClick={() => set('specs', [...f.specs, ['', '']])}>+ Add row</button>}
            </div>
            {f.specs.length === 0 ? <p className="mt-3 text-sm text-dim">e.g. Sensor → Full frame, Mount → Sony E, Battery → NP-FZ100 ×2</p> : (
              <div className="mt-4 space-y-2">
                {f.specs.map(([k, v], i) => (
                  <div key={i} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
                    <input className={`input h-10 ${specProblems.rows.has(i) ? 'border-bad' : ''}`} placeholder="Label" value={k} disabled={disabled} aria-invalid={specProblems.rows.has(i) || undefined}
                      onChange={(e) => set('specs', f.specs.map((s, j) => (j === i ? [e.target.value, s[1]] : s)))} />
                    <input className="input h-10" placeholder="Value" value={v} disabled={disabled}
                      onChange={(e) => set('specs', f.specs.map((s, j) => (j === i ? [s[0], e.target.value] : s)))} />
                    {canEdit && <button type="button" className="btn-ghost btn-sm" aria-label="Remove row" onClick={() => set('specs', f.specs.filter((_, j) => j !== i))}>✕</button>}
                  </div>
                ))}
                {specProblems.message && <p className="text-xs text-bad" role="alert">{specProblems.message}</p>}
              </div>
            )}
          </section>

        </div>

        <aside className="space-y-6 xl:sticky xl:top-6">
          <section className="card p-6 space-y-4">
            <h2 className="font-bold">Pricing</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="day">Day rate ₹</label>
                <input id="day" className="input" type="number" min={0} step="1" required value={f.day_rate} disabled={disabled} onChange={(e) => set('day_rate', e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="hour">Hourly ₹</label>
                <input id="hour" className="input" type="number" min={0} step="1" value={f.hourly_rate} disabled={disabled}
                  placeholder={day ? String(Math.round(day / (settings.data?.divisor ?? 10))) : 'auto'} onChange={(e) => set('hourly_rate', e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="dep">Deposit ₹</label>
                <input id="dep" className="input" type="number" min={0} step="1" value={f.deposit} disabled={disabled} onChange={(e) => set('deposit', e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="minh">Min hours</label>
                <input id="minh" className="input" type="number" min={1} step="1" value={f.min_hours} disabled={disabled}
                  placeholder={String(settings.data?.minHours ?? 4)} onChange={(e) => set('min_hours', e.target.value)} />
              </div>
            </div>
            {day > 0 && (
              <table className="w-full text-sm">
                <tbody className="divide-y divide-line">
                  {[6, 24, 28, 72].map((h) => (
                    <tr key={h}><td className="py-1.5 text-dim">{h < 24 ? `${h} hours` : h % 24 ? `${Math.floor(h / 24)} day ${h % 24} h` : `${h / 24} day${h > 24 ? 's' : ''}`}</td>
                      <td className="py-1.5 text-right font-semibold">{inr(estimate(day, hourly, h))}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="card p-6 space-y-4">
            <h2 className="font-bold">Visibility</h2>
            <Toggle checked={f.is_published} disabled={disabled} onChange={(v) => set('is_published', v)} label="Published on website" />
            <Toggle checked={f.is_featured} disabled={disabled} onChange={(v) => set('is_featured', v)} label="Show as Popular" />
          </section>

          {id && canEdit && (
            <button type="button" className="btn-ghost text-bad w-full" disabled={remove.isPending}
              onClick={() => confirm(`Delete “${f.name}” permanently? Its photos and units are removed too. Hiding it is safer.`) && remove.mutate()}>
              Delete product
            </button>
          )}
        </aside>
      </form>

      {/* Photos and units save on their own, so they live OUTSIDE the product form */}
      <div className="mt-6 space-y-6 xl:max-w-[calc(100%-384px)]">
        {id ? <Images productId={id} name={f.name} canEdit={canEdit} /> : <p className="text-sm text-dim">Save the product first to add photos and units.</p>}
        {id && <Units productId={id} canEdit={canEdit} />}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ photos */

function Images({ productId, name, canEdit }: { productId: string; name: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const key = ['product-images', productId];

  const imgs = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase().from('product_images').select('id, key, url, alt, sort_order').eq('product_id', productId).order('sort_order').order('created_at');
      if (error) throw error;
      return data as Image[];
    },
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['products'] }); };

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const list = [...files].slice(0, 10);
    let order = Math.max(-1, ...(imgs.data ?? []).map((i) => i.sort_order)) + 1;
    try {
      for (const [n, file] of list.entries()) {
        setBusy(`Processing photo ${n + 1} of ${list.length}…`);
        const v = await productVariants(file);
        const base = `products/${productId}/${randomId(12)}`;
        for (const s of SIZES) {
          await api(`/media/upload?base=${encodeURIComponent(base)}&size=${s}`, { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: v.blobs[s] });
        }
        const { error } = await supabase().from('product_images').insert({ product_id: productId, key: base, alt: name, width: v.width, height: v.height, sort_order: order++ });
        if (error) throw error;
      }
      toast(list.length === 1 ? 'Photo added' : `${list.length} photos added`);
    } catch (e) {
      toast(friendlyError(e), false);
    } finally {
      setBusy(null);
      refresh();
    }
  }

  async function move(i: number, dir: -1 | 1) {
    const arr = [...(imgs.data ?? [])];
    const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    await Promise.all(arr.map((im, idx) => supabase().from('product_images').update({ sort_order: idx }).eq('id', im.id)));
    refresh();
  }

  async function remove(im: Image) {
    if (!confirm('Remove this photo?')) return;
    const { error } = await supabase().from('product_images').delete().eq('id', im.id);
    if (error) return toast(friendlyError(error), false);
    if (im.key) await api(`/media?base=${encodeURIComponent(im.key)}`, { method: 'DELETE' }).catch(() => null);
    refresh();
  }

  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">Photos</h2>
          <p className="text-xs text-dim">First photo is the cover. Resized to WebP automatically (400 / 800 / 1600 px).</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ImageSizeInfo label="Photo size" best="1600 × 1200" min="1200 × 900" ratio="4 : 3" aspect="aspect-[4/3]"
            shape="Landscape, 4:3. Product cards and the product page show photos in this shape on every screen."
            note="Gallery thumbnails are square, so the middle of the photo matters most." />
          {canEdit && (
            <label className={`btn-dark btn-sm cursor-pointer ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
              + Upload photos
              <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
            </label>
          )}
        </div>
      </div>
      {busy && <p className="mt-3 text-sm text-dim">{busy}</p>}
      {imgs.isLoading ? <Loading /> : !imgs.data?.length ? <p className="mt-4 text-sm text-dim">No photos yet.</p> : (
        <ul className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {imgs.data.map((im, i) => (
            <li key={im.id} className="relative group rounded-xl overflow-hidden border border-line bg-soft aspect-[4/3]">
              <img src={imageUrl(im, 400) ?? ''} alt={im.alt ?? ''} className="size-full object-cover" />
              {i === 0 && <span className="absolute left-2 top-2 badge-brand">Cover</span>}
              {!im.key && <span className="absolute right-2 top-2 badge bg-night/80 text-white">Sample</span>}
              {canEdit && (
                <div className="absolute inset-x-0 bottom-0 flex justify-between gap-1 p-1.5 bg-gradient-to-t from-black/70 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  <span className="flex gap-1">
                    <button type="button" className="btn btn-sm h-7 px-2 bg-white/90 text-night" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move left">←</button>
                    <button type="button" className="btn btn-sm h-7 px-2 bg-white/90 text-night" disabled={i === imgs.data!.length - 1} onClick={() => move(i, 1)} aria-label="Move right">→</button>
                  </span>
                  <button type="button" className="btn btn-sm h-7 px-2 bg-bad text-white dark:text-night" onClick={() => remove(im)}>Remove</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------- units */

const STATUS_BADGE: Record<string, string> = { available: 'badge-ok', maintenance: 'badge-warn', retired: 'badge-dim', lost: 'badge-bad' };

function Units({ productId, canEdit }: { productId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(1);
  const [adjust, setAdjust] = useState<Unit | null>(null);
  const key = ['product-units', productId];

  const units = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase().from('product_units').select('id, asset_tag, serial_no, status, condition, notes, purchase_date').eq('product_id', productId).order('asset_tag');
      if (error) throw error;
      return data as Unit[];
    },
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['products'] }); qc.invalidateQueries({ queryKey: ['inventory'] }); };

  const add = useMutation({
    mutationFn: async (n: number) => {
      const { data: tags, error } = await supabase().rpc('next_asset_tags', { p_count: n });
      if (error) throw error;
      const { error: e2 } = await supabase().from('product_units').insert((tags as string[]).map((t) => ({ product_id: productId, asset_tag: t })));
      if (e2) throw e2;
    },
    onSuccess: () => { toast('Units added'); refresh(); },
    onError: (e) => toast(friendlyError(e), false),
  });

  async function saveField(u: Unit, field: 'serial_no' | 'notes', value: string) {
    if ((u[field] ?? '') === value) return;
    const { error } = await supabase().from('product_units').update({ [field]: value || null }).eq('id', u.id);
    if (error) toast(friendlyError(error), false);
    else refresh();
  }

  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">Units (serial numbers)</h2>
          <p className="text-xs text-dim">Each physical item you own. Stock = available units.</p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <input className="input h-9 w-20" type="number" min={1} max={50} value={adding} onChange={(e) => setAdding(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} aria-label="Units to add" />
            <button type="button" className="btn-dark btn-sm" disabled={add.isPending} onClick={() => add.mutate(adding)}>+ Add units</button>
          </div>
        )}
      </div>
      {units.isLoading ? <Loading /> : !units.data?.length ? <p className="mt-4 text-sm text-dim">No units yet. This product cannot be booked until it has at least one.</p> : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim"><tr>
              <th className="py-2 pr-3">Asset tag</th><th className="py-2 pr-3">Serial no.</th><th className="py-2 pr-3">Notes</th><th className="py-2 pr-3">Status</th><th className="py-2"></th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {units.data.map((u) => (
                <tr key={u.id}>
                  <td className="py-2 pr-3 font-mono text-xs">{u.asset_tag}</td>
                  <td className="py-2 pr-3"><input className="input h-9 text-sm" defaultValue={u.serial_no ?? ''} disabled={!canEdit} placeholder="—" onBlur={(e) => saveField(u, 'serial_no', e.target.value.trim())} /></td>
                  <td className="py-2 pr-3"><input className="input h-9 text-sm" defaultValue={u.notes ?? ''} disabled={!canEdit} placeholder="e.g. includes 2 batteries" onBlur={(e) => saveField(u, 'notes', e.target.value.trim())} /></td>
                  <td className="py-2 pr-3 whitespace-nowrap"><span className={STATUS_BADGE[u.status]}>{u.status}</span> <span className="text-xs text-dim">{u.condition}</span></td>
                  <td className="py-2 text-right">{canEdit && <button type="button" className="btn-ghost btn-sm" onClick={() => setAdjust(u)}>Change…</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adjust && <AdjustUnit unit={adjust} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); refresh(); }} />}
    </section>
  );
}

export function AdjustUnit({ unit, onClose, onDone }: { unit: Pick<Unit, 'id' | 'asset_tag' | 'status' | 'condition'>; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState(unit.status);
  const [condition, setCondition] = useState(unit.condition);
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: async () => {
      const { error } = await supabase().rpc('adjust_unit', { p_unit: unit.id, p_status: status, p_condition: condition, p_reason: reason });
      if (error) throw error;
    },
    onSuccess: () => { toast('Unit updated'); onDone(); },
    onError: (e) => toast(friendlyError(e), false),
  });
  return (
    <Modal title={`Change ${unit.asset_tag}`} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="adj-status">Status</label>
            <select id="adj-status" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="available">Available</option>
              <option value="maintenance">In maintenance</option>
              <option value="retired">Retired / sold</option>
              <option value="lost">Lost</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="adj-cond">Condition</label>
            <select id="adj-cond" className="input" value={condition} onChange={(e) => setCondition(e.target.value)}>
              {['new', 'excellent', 'good', 'fair', 'damaged'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="adj-reason">Reason (saved in history)</label>
          <input id="adj-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Sensor cleaning at service centre" />
        </div>
        <button type="button" className="btn-primary w-full" disabled={!reason.trim() || m.isPending} onClick={() => m.mutate()}>Save change</button>
      </div>
    </Modal>
  );
}

/** Rows that would be lost on save: a repeated label (rows merge) or a value with no label (row dropped). */
function specIssues(specs: [string, string][]) {
  const rows = new Set<number>();
  const seen = new Map<string, number>();
  const dupes = new Set<string>();
  let unlabeled = 0;
  specs.forEach(([k, v], i) => {
    const key = k.trim().toLowerCase();
    if (!key) { if (v.trim()) { rows.add(i); unlabeled++; } return; }
    if (seen.has(key)) { rows.add(i); rows.add(seen.get(key)!); dupes.add(k.trim()); } else seen.set(key, i);
  });
  const parts: string[] = [];
  if (dupes.size) parts.push(`Each label can be used once. Rename the repeated ${[...dupes].map((d) => `“${d}”`).join(', ')} rows`);
  if (unlabeled) parts.push(`add a label to the ${unlabeled === 1 ? 'row' : `${unlabeled} rows`} with only a value`);
  const message = parts.length ? parts.join(', and ').replace(/^./, (c) => c.toUpperCase()) + '.' : '';
  return { rows, message };
}
