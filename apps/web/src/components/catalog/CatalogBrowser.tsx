import { useEffect, useMemo, useRef, useState } from 'react';
import type { Snapshot } from '../../lib/catalog';
import { iconPaths } from '../../lib/fly';
import ProductCard from './ProductCard';

type Sort = 'featured' | 'price-asc' | 'price-desc' | 'name';
type Filters = { sort: Sort; brands: string[]; price: string; avail: boolean };
const PAGE = 24;
const NONE: Filters = { sort: 'featured', brands: [], price: '', avail: false };
const SORTS: [Sort, string][] = [['featured', 'Featured'], ['price-asc', 'Price: low to high'], ['price-desc', 'Price: high to low'], ['name', 'Name A–Z']];
const PRICES: [string, string, number, number][] = [
  ['u500', 'Under ₹500', 0, 499], ['500-1500', '₹500 – ₹1,500', 500, 1500], ['1500-3000', '₹1,500 – ₹3,000', 1501, 3000], ['3000+', '₹3,000+', 3001, Infinity],
];
const RAIL_KEY = 'luk-rail';

// fold accents and letters NFKD leaves alone (RØDE → rode), drop punctuation
const FOLD: Record<string, string> = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', đ: 'd', ł: 'l', þ: 'th' };
/** filters and search as written in the page URL */
function fromUrl(): { q: string; f: Filters } {
  const p = new URLSearchParams(location.search);
  const price = p.get('price') ?? '';
  return {
    q: p.get('q') ?? '',
    f: {
      sort: SORTS.find(([k]) => k === p.get('sort'))?.[0] ?? 'featured',
      brands: (p.get('brand') ?? '').split(',').filter(Boolean),
      price: PRICES.some(([k]) => k === price) ? price : '',
      avail: p.get('avail') === '1',
    },
  };
}

const norm = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[øæœßđłþ]/g, (c) => FOLD[c]).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function Icon({ name, className = 'size-5' }: { name: string | null; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {iconPaths(name).map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

/**
 * Instant catalog search & filter. The full catalog is in the page, so nothing waits for the network.
 * Desktop/tablet: category chips + search + brand + sort. Phones: collapsible category rail,
 * search bar and a side drawer with sort / brand / price / availability.
 */
export default function CatalogBrowser({ snapshot, initialCategory }: { snapshot: Snapshot; initialCategory: string | null }) {
  const catTitle: Record<string, string> = Object.fromEntries(snapshot.categories.map((c) => [c.slug, c.name]));
  const [category, setCategory] = useState<string | null>(initialCategory);
  const [q, setQ] = useState('');
  const [f, setF] = useState<Filters>(NONE);
  const [limit, setLimit] = useState(PAGE);
  const [rail, setRail] = useState(true);
  const [draft, setDraft] = useState<Filters | null>(null);
  const [anim, setAnim] = useState(false); // no rail slide on first paint
  const drawerRef = useRef<HTMLDivElement>(null);
  const pending = useRef<Filters | null>(null); // filters to apply once Back has closed the drawer
  const listTop = useRef<HTMLDivElement>(null);

  // read ?q= &sort= &brand= &price= &avail= after hydration (the HTML itself is cached without them)
  useEffect(() => {
    const u = fromUrl();
    setQ(u.q);
    setF(u.f);
    try { if (localStorage.getItem(RAIL_KEY) === 'closed') setRail(false); } catch {}
    requestAnimationFrame(() => requestAnimationFrame(() => setAnim(true)));
    // a reload while the drawer was open leaves its marker on this history entry
    if (history.state?.lukDrawer) history.replaceState(null, '');
    const onPop = () => {
      const slug = location.pathname.split('/')[2] || null;
      setCategory(slug);
      document.title = `${slug ? catTitle[slug] ?? slug : 'Rent equipment'} · Lights Up Kochi`;
      setDraft(null); // Back closes the filter drawer
      // Back/Forward restore that page's filters; an Apply from the drawer wins over them
      const u = fromUrl();
      setQ(u.q);
      setF(pending.current ?? u.f);
      pending.current = null;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // keep the URL shareable
  useEffect(() => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (f.sort !== 'featured') p.set('sort', f.sort);
    if (f.brands.length) p.set('brand', f.brands.join(','));
    if (f.price) p.set('price', f.price);
    if (f.avail) p.set('avail', '1');
    const path = category ? `/rent/${category}` : '/rent';
    const next = path + (p.toString() ? `?${p}` : '');
    if (next !== location.pathname + location.search) history.replaceState(history.state, '', next);
  }, [q, f, category]);

  useEffect(() => setLimit(PAGE), [q, f, category]);

  const catName = useMemo(() => Object.fromEntries(snapshot.categories.map((c) => [c.slug, c.name])), [snapshot]);
  const index = useMemo(
    () => snapshot.products.map((p) => ({ p, text: norm([p.name, p.brand, p.summary, p.tags.join(' '), catName[p.category ?? '']].join(' ')) })),
    [snapshot, catName],
  );
  const inCategory = useMemo(() => index.filter(({ p }) => !category || p.category === category), [index, category]);
  const brandCounts = useMemo(() => {
    const m = new Map<string, number>();
    inCategory.forEach(({ p }) => p.brand && m.set(p.brand, (m.get(p.brand) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [inCategory]);

  const run = (fl: Filters) => {
    const terms = norm(q).split(' ').filter(Boolean);
    const pr = PRICES.find(([k]) => k === fl.price);
    const list = inCategory
      .filter(({ p }) => !fl.brands.length || (p.brand && fl.brands.includes(p.brand)))
      .filter(({ p }) => !pr || (p.day >= pr[2] && p.day <= pr[3]))
      .filter(({ p }) => !fl.avail || p.units > 0)
      .filter(({ text }) => terms.every((t) => text.includes(t)))
      .map(({ p }) => p);
    if (fl.sort === 'price-asc') list.sort((a, b) => a.day - b.day);
    else if (fl.sort === 'price-desc') list.sort((a, b) => b.day - a.day);
    else if (fl.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  };
  const results = useMemo(() => run(f), [inCategory, q, f]); // eslint-disable-line react-hooks/exhaustive-deps
  const draftCount = useMemo(() => (draft ? run(draft).length : 0), [draft, inCategory, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickCategory = (slug: string | null) => {
    setCategory(slug);
    // drop brands that do not exist in the new category
    const ok = new Set(snapshot.products.filter((p) => !slug || p.category === slug).map((p) => p.brand));
    setF((x) => ({ ...x, brands: x.brands.filter((b) => ok.has(b)) }));
    history.pushState(null, '', slug ? `/rent/${slug}` : '/rent');
    document.title = `${slug ? catName[slug] : 'Rent equipment'} · Lights Up Kochi`;
  };
  const toggleRail = (open: boolean) => {
    setRail(open);
    try { localStorage.setItem(RAIL_KEY, open ? 'open' : 'closed'); } catch {}
  };

  // drawer: open with a history entry (so Back closes it), lock page scroll, Esc closes
  const openDrawer = () => { setDraft({ ...f, brands: [...f.brands] }); history.pushState({ lukDrawer: true }, ''); };
  const closeDrawer = (apply: boolean) => {
    // leave the drawer's history entry first; apply after it is gone so the URL update lands on the page entry
    if (history.state?.lukDrawer) { pending.current = apply ? draft : null; history.back(); }
    else if (apply && draft) setF(draft);
    setDraft(null);
    if (apply) setTimeout(() => listTop.current?.scrollIntoView({ block: 'start' }), 50);
  };
  useEffect(() => {
    if (!draft) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    drawerRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [draft !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const nActive = f.brands.length + (f.price ? 1 : 0) + (f.avail ? 1 : 0) + (f.sort !== 'featured' ? 1 : 0);
  const chips: { key: string; label: string; clear: () => void }[] = [
    ...f.brands.map((b) => ({ key: `b:${b}`, label: b, clear: () => setF((x) => ({ ...x, brands: x.brands.filter((y) => y !== b) })) })),
    ...(f.price ? [{ key: 'price', label: PRICES.find(([k]) => k === f.price)![1], clear: () => setF((x) => ({ ...x, price: '' })) }] : []),
    ...(f.avail ? [{ key: 'avail', label: 'Available now', clear: () => setF((x) => ({ ...x, avail: false })) }] : []),
  ];
  const cats = [{ slug: null as string | null, name: 'All' }, ...snapshot.categories.map((c) => ({ slug: c.slug, name: c.name }))];
  const curCat = cats.find((c) => c.slug === category) ?? cats[0];

  const searchBox = (cls: string) => (
    <label className={`relative ${cls}`}>
      <span className="sr-only">Search equipment</span>
      <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-dim" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input className="input pl-10" type="search" placeholder="Search cameras, lenses, lights…" value={q} onChange={(e) => setQ(e.target.value)} />
    </label>
  );

  return (
    <div>
      {/* ---------- tablet & desktop controls ---------- */}
      <div className="hidden md:block">
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="tablist" aria-label="Categories">
          {cats.map((c) => (
            <a key={c.slug ?? 'all'} href={c.slug ? `/rent/${c.slug}` : '/rent'} role="tab" aria-selected={c.slug === category}
              onClick={(e) => { e.preventDefault(); pickCategory(c.slug); }}
              className={`shrink-0 rounded-full px-4 h-10 inline-flex items-center text-sm font-bold border transition-colors ${c.slug === category ? 'bg-ink text-bg border-ink' : 'bg-surface border-line hover:border-ink'}`}>
              {c.name}
            </a>
          ))}
        </div>
        <div className="mt-4 grid gap-3 grid-cols-[1fr_180px_180px]">
          {searchBox('')}
          <select className="input" value={f.brands.length === 1 ? f.brands[0] : f.brands.length > 1 ? '__multi' : ''} onChange={(e) => e.target.value !== '__multi' && setF((x) => ({ ...x, brands: e.target.value ? [e.target.value] : [] }))} aria-label="Brand">
            <option value="">All brands</option>
            {f.brands.length > 1 && <option value="__multi" hidden>{f.brands.length} brands</option>}
            {brandCounts.map(([b]) => <option key={b} value={b}>{b}</option>)}
          </select>
          <select className="input" value={f.sort} onChange={(e) => setF((x) => ({ ...x, sort: e.target.value as Sort }))} aria-label="Sort">
            {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
      </div>

      {/* ---------- phone: sticky search + filter bar ---------- */}
      <div className="md:hidden sticky top-[72px] z-30 -mx-[clamp(16px,4vw,56px)] px-3 py-2 bg-bg/95 backdrop-blur border-b border-line flex gap-2">
        <button type="button" onClick={() => toggleRail(!rail)} aria-expanded={rail} aria-controls="catRail" aria-label={rail ? 'Hide categories' : 'Show categories'}
          className="btn-outline w-11 px-0 shrink-0">
          <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 4h16v16H4zM9 4v16" />{rail ? <path d="M15 10l-2 2 2 2" /> : <path d="M13 10l2 2-2 2" />}
          </svg>
        </button>
        {searchBox('flex-1 min-w-0 [&_input]:h-11')}
        <button type="button" onClick={openDrawer} className="btn-outline h-11 px-3 shrink-0 gap-1.5" aria-haspopup="dialog">
          <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
          Filter{nActive > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-brand text-night text-[11px] font-extrabold grid place-items-center">{nActive}</span>}
        </button>
      </div>

      <div className="flex md:block max-md:-mx-[clamp(16px,4vw,56px)]">
        {/* ---------- phone: collapsible category rail ---------- */}
        <nav id="catRail" aria-label="Categories" aria-hidden={!rail}
          className={`md:hidden shrink-0 sticky top-[133px] self-start h-[calc(100dvh-133px)] overflow-y-auto overflow-x-hidden bg-surface border-r ${anim ? 'transition-[width,border-color] duration-300 ease-out' : ''} ${rail ? 'w-[76px] border-line' : 'w-0 border-transparent'}`}>
          <ul className="w-[76px] py-1">
            {cats.map((c) => {
              const on = c.slug === category;
              return (
                <li key={c.slug ?? 'all'}>
                  <a href={c.slug ? `/rent/${c.slug}` : '/rent'} tabIndex={rail ? 0 : -1} aria-current={on ? 'page' : undefined}
                    onClick={(e) => { e.preventDefault(); pickCategory(c.slug); listTop.current?.scrollIntoView({ block: 'start' }); }}
                    className={`block px-1 py-2.5 text-center text-[11px] leading-tight border-l-[3px] ${on ? 'border-brand bg-bg text-ink font-bold' : 'border-transparent text-dim'}`}>
                    <span className={`mx-auto mb-1 grid size-10 place-items-center rounded-xl transition-colors ${on ? 'bg-brand text-night' : 'bg-soft text-ink'}`}>
                      <Icon name={c.slug ?? 'all'} />
                    </span>
                    {c.name}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* ---------- results ---------- */}
        <div className="flex-1 min-w-0 max-md:px-2.5 max-md:pt-2.5" ref={listTop} style={{ scrollMarginTop: 140 }}>
          {(!rail || chips.length > 0) && (
            <div className={`flex flex-wrap gap-1.5 mb-2 md:mt-4 md:mb-0 ${chips.length ? '' : 'md:hidden'}`}>
              {!rail && (
                <button type="button" onClick={() => toggleRail(true)} className="md:hidden h-8 pl-2 pr-3 rounded-full bg-night text-white text-xs font-bold inline-flex items-center gap-1.5 dark:bg-brand dark:text-night">
                  <Icon name={curCat.slug ?? 'all'} className="size-4" />{curCat.name} ›
                </button>
              )}
              {chips.map((c) => (
                <button key={c.key} type="button" onClick={c.clear} aria-label={`Remove filter ${c.label}`} className="h-8 px-3 rounded-full bg-brand text-night text-xs font-bold inline-flex items-center gap-1">
                  {c.label} <span aria-hidden="true">✕</span>
                </button>
              ))}
              {chips.length > 1 && (
                <button type="button" onClick={() => setF((x) => ({ ...x, brands: [], price: '', avail: false }))} className="h-8 px-2 text-xs font-bold text-dim underline">Clear all</button>
              )}
            </div>
          )}

          <h2 className="sr-only">Equipment</h2>
          <p className="md:mt-5 text-sm text-dim flex justify-between gap-2" aria-live="polite">
            <span>
              {results.length} {results.length === 1 ? 'item' : 'items'}
              {category ? ` in ${catName[category] ?? category}` : ''}
              {q ? ` matching “${q}”` : ''}
            </span>
            {f.sort !== 'featured' && <span className="md:hidden">{SORTS.find(([k]) => k === f.sort)![1]}</span>}
          </p>

          {results.length === 0 ? (
            <div className="card mt-4 p-10 text-center">
              <p className="font-bold">Nothing found</p>
              <p className="mt-1 text-sm text-dim">Try a different word, or ask us on WhatsApp — we may have it.</p>
              <button className="btn-outline mt-5" onClick={() => { setQ(''); setF(NONE); }}>Clear filters</button>
            </div>
          ) : (
            <>
              <ul className="mt-3 md:mt-4 grid gap-2.5 md:gap-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                {results.slice(0, limit).map((p, i) => (
                  <li key={p.id}>
                    <ProductCard
                      eager={i < 4}
                      item={{ href: `/product/${p.slug}`, name: p.name, eyebrow: catName[p.category ?? ''] ?? null, summary: p.summary, day: p.day, hour: p.hour, img: p.img, badge: p.featured ? 'Popular' : null, muted: p.units === 0 }}
                      quick={{ type: 'product', id: p.id, slug: p.slug, name: p.name, img: p.img, max: p.units, category: p.category }}
                    />
                  </li>
                ))}
              </ul>
              {results.length > limit && (
                <div className="mt-8 text-center">
                  <button className="btn-outline" onClick={() => setLimit((l) => l + PAGE)}>Show more ({results.length - limit} left)</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* ---------- phone: filter drawer ---------- */}
      <div className={`md:hidden fixed inset-0 z-50 ${draft ? '' : 'pointer-events-none'}`} aria-hidden={!draft} inert={!draft}>
        <div className={`absolute inset-0 bg-black/45 transition-opacity duration-300 ${draft ? 'opacity-100' : 'opacity-0'}`} onClick={() => closeDrawer(false)} />
        <div ref={drawerRef} role="dialog" aria-modal="true" aria-label="Filter and sort" tabIndex={-1}
          className={`absolute inset-y-0 right-0 w-[86%] max-w-sm bg-surface flex flex-col outline-none transition-transform duration-300 ease-[cubic-bezier(.2,.8,.2,1)] ${draft ? 'translate-x-0' : 'translate-x-full'}`}>
          <div className="flex items-center justify-between px-5 h-16 border-b border-line">
            <h2 className="text-lg font-bold">Filter and sort</h2>
            <button type="button" onClick={() => closeDrawer(false)} className="btn-ghost w-11 px-0" aria-label="Close filters">
              <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          {draft && (
            <div className="flex-1 overflow-y-auto">
              <fieldset className="px-5 py-4 border-b border-line">
                <legend className="sr-only">Sort by</legend>
                <p className="font-bold mb-2" aria-hidden="true">Sort by</p>
                {SORTS.map(([k, l]) => (
                  <label key={k} className="flex items-center gap-3 py-2 cursor-pointer">
                    <input type="radio" name="sort" className="size-[18px] accent-[var(--color-brand-ink)] dark:accent-[var(--color-brand)]" checked={draft.sort === k} onChange={() => setDraft({ ...draft, sort: k })} />{l}
                  </label>
                ))}
              </fieldset>
              {brandCounts.length > 0 && (
                <fieldset className="px-5 py-4 border-b border-line">
                  <legend className="sr-only">Brand</legend>
                  <p className="font-bold mb-2" aria-hidden="true">Brand</p>
                  {brandCounts.map(([b, n]) => (
                    <label key={b} className="flex items-center gap-3 py-2 cursor-pointer">
                      <input type="checkbox" className="size-[18px] accent-[var(--color-brand-ink)] dark:accent-[var(--color-brand)]" checked={draft.brands.includes(b)}
                        onChange={(e) => setDraft({ ...draft, brands: e.target.checked ? [...draft.brands, b] : draft.brands.filter((x) => x !== b) })} />
                      <span className="flex-1">{b}</span><span className="text-xs text-dim">{n}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              <div className="px-5 py-4 border-b border-line">
                <p className="font-bold mb-3">Day price</p>
                <div className="flex flex-wrap gap-2">
                  {PRICES.map(([k, l]) => (
                    <button key={k} type="button" aria-pressed={draft.price === k} onClick={() => setDraft({ ...draft, price: draft.price === k ? '' : k })}
                      className={`h-10 px-4 rounded-full text-sm font-bold border ${draft.price === k ? 'bg-ink text-bg border-ink' : 'border-line'}`}>{l}</button>
                  ))}
                </div>
              </div>
              <label className="px-5 py-4 flex items-center justify-between gap-4 cursor-pointer">
                <span><span className="font-bold block">Available now only</span><span className="text-sm text-dim">Hide gear that is all rented out</span></span>
                <input type="checkbox" role="switch" className="sr-only peer" checked={draft.avail} onChange={(e) => setDraft({ ...draft, avail: e.target.checked })} />
                <span className="relative w-12 h-7 shrink-0 rounded-full bg-line peer-checked:bg-brand-ink dark:peer-checked:bg-brand peer-focus-visible:ring-2 ring-brand transition-colors after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5" aria-hidden="true" />
              </label>
            </div>
          )}
          <div className="p-4 border-t border-line flex gap-3">
            <button type="button" className="btn-outline h-12 px-5" onClick={() => draft && setDraft({ ...NONE })}>Clear</button>
            <button type="button" className="btn-primary h-12 flex-1 text-[15px] disabled:opacity-50 disabled:cursor-not-allowed" disabled={draftCount === 0} onClick={() => closeDrawer(true)}>
              {draftCount === 0 ? 'No matches' : `Show ${draftCount} ${draftCount === 1 ? 'item' : 'items'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
