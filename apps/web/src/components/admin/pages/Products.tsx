import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, atLeast, friendlyError, type Me } from '../../../lib/supabase';
import { imageUrl } from '../../../lib/catalog';
import { PageHeader, Loading, ErrorBox, Empty, useToast, inr } from '../ui';
import ProductEditor from './ProductEditor';
import CsvTools from './CsvTools';

type Row = {
  id: string; slug: string; name: string; brand: string | null; day_rate: number; is_published: boolean; is_featured: boolean;
  tags: string[]; category: { name: string } | null;
  product_images: { key: string | null; url: string | null; sort_order: number }[];
  product_units: { status: string }[];
};
const PAGE = 25;

export default function Products({ me, sub }: { me: Me; sub: string }) {
  if (sub) return <ProductEditor me={me} id={sub === 'new' ? null : sub} />;
  return <ProductList me={me} />;
}

function ProductList({ me }: { me: Me }) {
  const canEdit = atLeast(me.role, 'manager');
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState<'' | 'published' | 'hidden' | 'sample'>('');
  const [page, setPage] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(q.trim()); setPage(0); }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const cats = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const { data, error } = await supabase().from('categories').select('id, name, slug').order('sort_order');
      if (error) throw error;
      return data;
    },
  });

  const list = useQuery({
    queryKey: ['products', debounced, cat, status, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let req = supabase()
        .from('products')
        .select('id, slug, name, brand, day_rate, is_published, is_featured, tags, category:categories(name), product_images(key, url, sort_order), product_units(status)', { count: 'exact' })
        .order('sort_order')
        .order('name')
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (debounced) req = req.or(`name.ilike.%${debounced.replace(/[%,()]/g, ' ')}%,slug.ilike.%${debounced.replace(/[%,()]/g, ' ')}%,brand.ilike.%${debounced.replace(/[%,()]/g, ' ')}%`);
      if (cat) req = req.eq('category_id', cat);
      if (status === 'published') req = req.eq('is_published', true);
      if (status === 'hidden') req = req.eq('is_published', false);
      if (status === 'sample') req = req.contains('tags', ['sample-price']);
      const { data, error, count } = await req;
      if (error) throw error;
      return { rows: data as unknown as Row[], count: count ?? 0 };
    },
  });

  const toggle = useMutation({
    mutationFn: async ({ id, field, value }: { id: string; field: 'is_published' | 'is_featured'; value: boolean }) => {
      const { error } = await supabase().from('products').update({ [field]: value }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
    onError: (e) => toast(friendlyError(e), false),
  });

  const total = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <>
      <PageHeader
        title="Products"
        sub={`${total} products. Public pages update within about 5 minutes of a change.`}
        actions={canEdit && (
          <>
            <CsvTools />
            <a href="#/products/new" className="btn-primary">+ Add product</a>
          </>
        )}
      />

      <div className="grid gap-3 sm:grid-cols-[1fr_200px_180px] mb-4">
        <input className="input" type="search" placeholder="Search name, brand or slug…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={cat} onChange={(e) => { setCat(e.target.value); setPage(0); }} aria-label="Category">
          <option value="">All categories</option>
          {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(0); }} aria-label="Status">
          <option value="">Any status</option>
          <option value="published">Published</option>
          <option value="hidden">Hidden</option>
          <option value="sample">Sample prices (to review)</option>
        </select>
      </div>

      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data!.rows.length ? (
        <Empty>No products match. {canEdit && <a className="link" href="#/products/new">Add one</a>}</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-dim border-b border-line">
              <tr>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-right">Day rate</th>
                <th className="px-4 py-3 text-center">Units</th>
                <th className="px-4 py-3 text-center">Published</th>
                <th className="px-4 py-3 text-center">Popular</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data!.rows.map((p) => {
                const img = [...p.product_images].sort((a, b) => a.sort_order - b.sort_order)[0] ?? null;
                const avail = p.product_units.filter((u) => u.status === 'available').length;
                return (
                  <tr key={p.id} className="hover:bg-soft/50">
                    <td className="px-4 py-3">
                      <a href={`#/products/${p.id}`} className="flex items-center gap-3 group">
                        <span className="size-11 rounded-lg overflow-hidden bg-soft shrink-0">
                          {img && <img src={imageUrl(img, 400) ?? ''} alt="" loading="lazy" className="size-full object-cover" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold group-hover:underline">{p.name}</span>
                          <span className="block text-xs text-dim">
                            {p.brand ?? '—'} · {p.slug}
                            {p.tags.includes('sample-price') && <span className="badge-warn ml-2">sample price</span>}
                          </span>
                        </span>
                      </a>
                    </td>
                    <td className="px-4 py-3 text-dim">{p.category?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold">{inr(p.day_rate)}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={avail ? 'badge-ok' : 'badge-bad'}>{avail}/{p.product_units.length}</span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <input type="checkbox" className="size-4 accent-[var(--color-brand-ink)]" checked={p.is_published} disabled={!canEdit}
                        onChange={(e) => toggle.mutate({ id: p.id, field: 'is_published', value: e.target.checked })} aria-label={`Publish ${p.name}`} />
                    </td>
                    <td className="px-4 py-3 text-center">
                      <input type="checkbox" className="size-4 accent-[var(--color-brand-ink)]" checked={p.is_featured} disabled={!canEdit}
                        onChange={(e) => toggle.mutate({ id: p.id, field: 'is_featured', value: e.target.checked })} aria-label={`Feature ${p.name}`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex justify-between items-center px-4 py-3 border-t border-line">
            <button className="btn-outline btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>← Previous</button>
            <span className="text-xs text-dim">Page {page + 1} of {pages}</span>
            <button className="btn-outline btn-sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        </div>
      )}
    </>
  );
}
