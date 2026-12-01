import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '../../../lib/supabase';
import { slugify } from '../../../lib/images';
import { PageHeader, Loading, ErrorBox, useToast } from '../ui';

type Cat = { id: string; name: string; slug: string; description: string | null; sort_order: number; is_active: boolean; products: { count: number }[] };

export default function Categories() {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');

  const q = useQuery({
    queryKey: ['categories-admin'],
    queryFn: async () => {
      const { data, error } = await supabase().from('categories').select('id, name, slug, description, sort_order, is_active, products(count)').order('sort_order').order('name');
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
      <PageHeader title="Categories" sub="Order here is the order on the website. Changing a slug changes the page address." />
      <form className="card p-4 mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input className="input" placeholder="New category name, e.g. Drones" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-primary shrink-0" disabled={add.isPending}>Add</button>
      </form>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
        <ul className="card divide-y divide-line">
          {q.data!.map((c, i) => (
            <li key={c.id} className="p-4 grid gap-3 md:grid-cols-[auto_1fr_1fr_2fr_auto] items-center">
              <span className="flex flex-col">
                <button className="text-xs text-dim hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">▲</button>
                <button className="text-xs text-dim hover:text-ink disabled:opacity-30" disabled={i === q.data!.length - 1} onClick={() => move(i, 1)} aria-label="Move down">▼</button>
              </span>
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
