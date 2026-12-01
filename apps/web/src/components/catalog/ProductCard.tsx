import { imageUrl, imageSrcSet, inr, type Img } from '../../lib/catalog';

export interface CardItem {
  href: string;
  name: string;
  eyebrow?: string | null;
  summary?: string | null;
  day: number;
  hour: number;
  img: Img;
  badge?: string | null;
  muted?: boolean;
}

export default function ProductCard({ item, eager = false }: { item: CardItem; eager?: boolean }) {
  const src = imageUrl(item.img, 800);
  return (
    <a href={item.href} className="card group overflow-hidden flex flex-col hover:border-ink transition-colors">
      <div className="relative aspect-[4/3] bg-soft overflow-hidden">
        {src ? (
          <img
            src={src}
            srcSet={imageSrcSet(item.img)}
            sizes="(min-width: 1280px) 22vw, (min-width: 768px) 30vw, 48vw"
            alt={item.name}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            width={800}
            height={600}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="size-full grid place-items-center text-dim text-xs">No photo yet</div>
        )}
        {item.badge && <span className="absolute left-3 top-3 badge-brand">{item.badge}</span>}
        {item.muted && <span className="absolute right-3 top-3 badge bg-night/80 text-white">Currently out</span>}
      </div>
      <div className="p-4 flex-1 flex flex-col">
        {item.eyebrow && <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-dim">{item.eyebrow}</p>}
        <h3 className="mt-1 font-display font-bold leading-snug">{item.name}</h3>
        {item.summary && <p className="mt-1 text-xs text-dim line-clamp-2">{item.summary}</p>}
        <div className="mt-auto pt-4 flex items-end justify-between gap-2">
          <p>
            <span className="font-display text-xl font-bold">{inr(item.day)}</span>
            <span className="text-xs text-dim"> / day</span>
          </p>
          <p className="text-xs text-dim">{inr(item.hour)}/hr</p>
        </div>
      </div>
    </a>
  );
}
