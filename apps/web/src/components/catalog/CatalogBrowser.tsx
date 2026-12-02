import { useEffect, useMemo, useState } from 'react';
import type { Snapshot } from '../../lib/catalog';
import ProductCard from './ProductCard';

type Sort = 'featured' | 'price-asc' | 'price-desc' | 'name';
const PAGE = 24;

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Instant catalog search & filter. The full catalog (≈40 KB per 100 products) is in the page,
 * so typing, filtering and sorting never wait for the network.
 */
export default function CatalogBrowser({ snapshot, initialCategory }: { snapshot: Snapshot; initialCategory: string | null }) {
  const [category, setCategory] = useState<string | null>(initialCategory);
  const [q, setQ] = useState('');
  const [brand, setBrand] = useState('');
  const [sort, setSort] = useState<Sort>('featured');
  const [limit, setLimit] = useState(PAGE);

  // read ?q= & ?sort= after hydration (the HTML itself is cached without them)
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get('q')) setQ(p.get('q')!);
    if (p.get('sort')) setSort(p.get('sort') as Sort);
    if (p.get('brand')) setBrand(p.get('brand')!);
    const onPop = () => setCategory(location.pathname.split('/')[2] || null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // keep the URL shareable
  useEffect(() => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (sort !== 'featured') p.set('sort', sort);
    if (brand) p.set('brand', brand);
    const path = category ? `/rent/${category}` : '/rent';
    const next = path + (p.toString() ? `?${p}` : '');
    if (next !== location.pathname + location.search) history.replaceState(null, '', next);
  }, [q, sort, brand, category]);

  useEffect(() => setLimit(PAGE), [q, sort, brand, category]);

  const catName = useMemo(() => Object.fromEntries(snapshot.categories.map((c) => [c.slug, c.name])), [snapshot]);
  const index = useMemo(
    () => snapshot.products.map((p) => ({ p, text: norm([p.name, p.brand, p.summary, p.tags.join(' '), catName[p.category ?? '']].join(' ')) })),
    [snapshot, catName],
  );

  const inCategory = useMemo(() => index.filter(({ p }) => !category || p.category === category), [index, category]);
  const brands = useMemo(() => [...new Set(inCategory.map(({ p }) => p.brand).filter(Boolean))].sort() as string[], [inCategory]);

  const results = useMemo(() => {
    const terms = norm(q).split(' ').filter(Boolean);
    const list = inCategory
      .filter(({ p }) => !brand || p.brand === brand)
      .filter(({ text }) => terms.every((t) => text.includes(t)))
      .map(({ p }) => p);
    if (sort === 'price-asc') list.sort((a, b) => a.day - b.day);
    else if (sort === 'price-desc') list.sort((a, b) => b.day - a.day);
    else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [inCategory, q, brand, sort]);

  const chips = [{ slug: null as string | null, name: 'All' }, ...snapshot.categories.map((c) => ({ slug: c.slug, name: c.name }))];

  return (
    <div>
      {/* category chips */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="tablist" aria-label="Categories">
        {chips.map((c) => {
          const active = c.slug === category;
          return (
            <a
              key={c.slug ?? 'all'}
              href={c.slug ? `/rent/${c.slug}` : '/rent'}
              role="tab"
              aria-selected={active}
              onClick={(e) => {
                e.preventDefault();
                setCategory(c.slug);
                setBrand('');
                history.pushState(null, '', c.slug ? `/rent/${c.slug}` : '/rent');
                document.title = `${c.slug ? c.name : 'Rent equipment'} · Lights Up Kochi`;
              }}
              className={`shrink-0 rounded-full px-4 h-10 inline-flex items-center text-sm font-bold border transition-colors ${
                active ? 'bg-ink text-bg border-ink' : 'bg-surface border-line hover:border-ink'
              }`}
            >
              {c.name}
            </a>
          );
        })}
      </div>

      {/* search / filters */}
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_180px_180px]">
        <label className="relative">
          <span className="sr-only">Search equipment</span>
          <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-dim" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input className="input pl-10" type="search" placeholder="Search cameras, lenses, lights…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <select className="input" value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Brand">
          <option value="">All brands</option>
          {brands.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <select className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
          <option value="featured">Featured</option>
          <option value="price-asc">Price: low to high</option>
          <option value="price-desc">Price: high to low</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>

      <h2 className="sr-only">Equipment</h2>
      <p className="mt-5 text-sm text-dim" aria-live="polite">
        {results.length} {results.length === 1 ? 'item' : 'items'}
        {category ? ` in ${catName[category] ?? category}` : ''}
        {q ? ` matching “${q}”` : ''}
      </p>

      {results.length === 0 ? (
        <div className="card mt-4 p-10 text-center">
          <p className="font-bold">Nothing found</p>
          <p className="mt-1 text-sm text-dim">Try a different word, or ask us on WhatsApp — we may have it.</p>
          <button className="btn-outline mt-5" onClick={() => { setQ(''); setBrand(''); setCategory(null); }}>Clear filters</button>
        </div>
      ) : (
        <>
          <ul className="mt-4 grid gap-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
            {results.slice(0, limit).map((p, i) => (
              <li key={p.id}>
                <ProductCard
                  eager={i < 4}
                  item={{
                    href: `/product/${p.slug}`,
                    name: p.name,
                    eyebrow: catName[p.category ?? ''] ?? null,
                    summary: p.summary,
                    day: p.day,
                    hour: p.hour,
                    img: p.img,
                    badge: p.featured ? 'Popular' : null,
                    muted: p.units === 0,
                  }}
                  quick={{ type: 'product', id: p.id, slug: p.slug, name: p.name, img: p.img, max: p.units, category: p.category }}
                />
              </li>
            ))}
          </ul>
          {results.length > limit && (
            <div className="mt-8 text-center">
              <button className="btn-outline" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({results.length - limit} left)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
