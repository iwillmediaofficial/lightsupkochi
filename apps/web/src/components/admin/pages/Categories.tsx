import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '../../../lib/supabase';
import { imageUrl } from '../../../lib/catalog';
import { api } from '../../../lib/api';
import { productVariants, randomId, slugify, SIZES } from '../../../lib/images';
import { PageHeader, Loading, ErrorBox, useToast } from '../ui';

type Cat = { id: string; name: string; slug: string; description: string | null; sort_order: number; is_active: boolean; image_key: string | null; products: { count: number }[] };

export default function Categories() {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['categories-admin'],
    queryFn: async () => {
      const { data, error } = await supabase().from('categories').select('id, name, slug, description, sort_order, is_active, image_key, products(count)').order('sort_order').order('name');
      if (error) throw error;
      return data as unknown as Cat[];
    },
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['categories-admin'] }); qc.invalidateQueries({ queryKey: ['categories'] }); };

  const add = useMutation({
    mutationFn: async () => {
      const n = name.trim();
      if (!n) throw new Error('Enter a name');
      const max = Math.max(0, ...(q.data ?? []).map((c) => c.sort_order));
      const { error } = await supabase().from('categories').insert({ name: n, slug: slugify(n), sort_order: max + 1 });
      if (error) throw error;
    },
    onSuccess: () => { setName(''); toast('Category added'); refresh(); },
    onError: (e) => toast(/duplicate/i.test(friendlyError(e)) ? 'A category with this slug exists' : friendlyError(e), false),
  });

  async function update(c: Cat, patch: Partial<Cat>) {
    const { error } = await supabase().from('categories').update(patch).eq('id', c.id);
    if (error) toast(/duplicate/i.test(error.message) ? 'That slug is already used' : friendlyError(error), false);
    refresh();
  }

  // cover photo: 400/800/1600 WebP in R2; saved straight away
  async function uploadCover(c: Cat, file: File | undefined) {
    if (!file) return;
    setBusy(c.id);
    try {
      const v = await productVariants(file);
      const base = `categories/${slugify(c.slug) || 'category'}/${randomId(12)}`;
      for (const s of SIZES) await api(`/media/upload?base=${encodeURIComponent(base)}&size=${s}`, { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: v.blobs[s] });
      const { error } = await supabase().from('categories').update({ image_key: base }).eq('id', c.id);
      if (error) throw error;
      if (c.image_key) api(`/media?base=${encodeURIComponent(c.image_key)}`, { method: 'DELETE' }).catch(() => null);
      toast('Cover saved. The home page updates within 5 minutes.');
    } catch (e) {
      toast(friendlyError(e), false);
    } finally {
      setBusy(null);
      refresh();
    }
  }
  async function removeCover(c: Cat) {
    if (!c.image_key || !confirm(`Remove the cover of “${c.name}”? The home page will use a product photo instead.`)) return;
    const { error } = await supabase().from('categories').update({ image_key: null }).eq('id', c.id);
    if (error) return toast(friendlyError(error), false);
    api(`/media?base=${encodeURIComponent(c.image_key)}`, { method: 'DELETE' }).catch(() => null);
    toast('Cover removed');
    refresh();
  }

  async function move(i: number, dir: -1 | 1) {
    const arr = [...(q.data ?? [])];
    const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    await Promise.all(arr.map((c, idx) => supabase().from('categories').update({ sort_order: idx + 1 }).eq('id', c.id)));
    refresh();
  }

  async function remove(c: Cat) {
    const n = c.products[0]?.count ?? 0;
    if (!confirm(n ? `${n} products are in “${c.name}”. They will have no category. Delete anyway?` : `Delete “${c.name}”?`)) return;
    const { error } = await supabase().from('categories').delete().eq('id', c.id);
    if (error) toast(friendlyError(error), false);
    refresh();
  }

  return (
    <>
      <PageHeader title="Categories" sub="Order here is the order on the website. Changing a slug changes the page address. Without a cover photo, the home page shows a product photo from the category." actions={<CoverSizeInfo />} />
      <form className="card p-4 mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input className="input" placeholder="New category name, e.g. Drones" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-primary shrink-0" disabled={add.isPending}>Add</button>
      </form>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
        <ul className="card divide-y divide-line">
          {q.data!.map((c, i) => (
            <li key={c.id} className="p-4 grid gap-3 md:grid-cols-[auto_auto_1fr_1fr_2fr_auto] items-center">
              <span className="flex flex-col">
                <button className="text-xs text-dim hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">▲</button>
                <button className="text-xs text-dim hover:text-ink disabled:opacity-30" disabled={i === q.data!.length - 1} onClick={() => move(i, 1)} aria-label="Move down">▼</button>
              </span>
              <div className="flex items-center gap-2">
                <label className={`relative block w-20 aspect-video rounded-lg overflow-hidden bg-soft border border-line cursor-pointer group ${busy === c.id ? 'opacity-50 pointer-events-none' : ''}`} title={(c.image_key ? 'Change cover photo' : 'Upload cover photo') + ' (best 1600 × 900 px)'}>
                  {c.image_key
                    ? <img src={imageUrl({ key: c.image_key, url: null }, 400)!} alt="" className="size-full object-cover" />
                    : <span className="absolute inset-0 grid place-items-center text-[10px] leading-tight text-dim text-center px-1">{busy === c.id ? 'Uploading…' : '+ Cover'}</span>}
                  {c.image_key && <span className="absolute inset-0 grid place-items-center bg-black/50 text-[10px] font-bold text-white opacity-0 group-hover:opacity-100 transition-opacity">{busy === c.id ? 'Uploading…' : 'Change'}</span>}
                  <input type="file" accept="image/*" className="sr-only" aria-label={`Cover photo for ${c.name}`} onChange={(e) => { uploadCover(c, e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {c.image_key && <button className="text-xs text-dim hover:text-bad" onClick={() => removeCover(c)} aria-label={`Remove cover of ${c.name}`}>✕</button>}
              </div>
              <input className="input h-10" defaultValue={c.name} aria-label="Name" onBlur={(e) => e.target.value.trim() !== c.name && update(c, { name: e.target.value.trim() })} />
              <input className="input h-10 font-mono text-sm" defaultValue={c.slug} aria-label="Slug" onBlur={(e) => slugify(e.target.value) !== c.slug && update(c, { slug: slugify(e.target.value) })} />
              <input className="input h-10" defaultValue={c.description ?? ''} placeholder="Short description" aria-label="Description" onBlur={(e) => e.target.value !== (c.description ?? '') && update(c, { description: e.target.value || null })} />
              <span className="flex items-center gap-3 justify-end whitespace-nowrap">
                <span className="text-xs text-dim">{c.products[0]?.count ?? 0} items</span>
                <label className="text-xs flex items-center gap-1.5"><input type="checkbox" checked={c.is_active} onChange={(e) => update(c, { is_active: e.target.checked })} /> Visible</label>
                <button className="btn-ghost btn-sm text-bad" onClick={() => remove(c)}>Delete</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** "i" button: the best cover photo size. Opens on click or tap (works on phones); Esc or a click outside closes it. */
function CoverSizeInfo() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    // place it under the button, kept inside the page content (never under the sidebar or off screen)
    const place = () => {
      const b = box.current?.querySelector('button')?.getBoundingClientRect();
      if (!b) return;
      const area = box.current?.closest('main')?.getBoundingClientRect();
      const minL = Math.max(16, area?.left ?? 0), maxR = Math.min(innerWidth - 16, area?.right ?? innerWidth);
      const width = Math.min(320, maxR - minL);
      const left = Math.min(Math.max(b.left, minL), maxR - width);
      setPos({ left, top: b.bottom + 8, width });
    };
    place();
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc);
      removeEventListener('resize', place); removeEventListener('scroll', place, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" className="btn-outline btn-sm gap-2" aria-expanded={open} aria-controls="cover-size-info" onClick={() => setOpen((o) => !o)}>
        <span className="grid place-items-center size-5 rounded-full border-[1.5px] border-current text-[11px] font-bold italic font-serif leading-none" aria-hidden="true">i</span>
        Cover photo size
      </button>
      {open && pos && (
        <div id="cover-size-info" role="dialog" aria-label="Cover photo size" style={{ left: pos.left, top: pos.top, width: pos.width }} className="fixed z-50 card p-4 shadow-xl text-sm">
          <p className="font-bold">Best size: 1600 × 900 px</p>
          <p className="mt-1 text-dim">Landscape, 16:9. The card shows the photo in this shape on phones, tablets and desktops.</p>
          <div className="mt-3 aspect-video rounded-lg border-2 border-dashed border-line grid place-items-center text-xs text-dim">16 : 9</div>
          <ul className="mt-3 space-y-1.5 text-dim list-disc pl-4">
            <li>Smallest: <b className="text-ink">1200 × 675 px</b>. Smaller photos look soft on large screens.</li>
            <li>Other shapes are cropped from the middle, so keep the gear in the centre.</li>
            <li>JPG, PNG or WebP. Big files are fine: the site makes smaller versions for each screen.</li>
          </ul>
        </div>
      )}
    </div>
  );
}
