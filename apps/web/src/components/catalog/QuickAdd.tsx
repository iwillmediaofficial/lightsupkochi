import { useEffect, useState, type MouseEvent } from 'react';
import { readCart, setCartQty, cartCount, onCartChange } from '../../lib/cart';
import { flyToBooking, bookingToast } from '../../lib/fly';
import type { Img } from '../../lib/catalog';

export type QuickItem = { type: 'product' | 'kit'; id: string; slug: string; name: string; img: Img; max: number; category?: string | null };

/** Add button on catalog cards; becomes a − n + stepper once the item is in the booking. */
export default function QuickAdd({ item }: { item: QuickItem }) {
  const [qty, setQty] = useState(0);
  const ref = { type: item.type, id: item.id, slug: item.slug, name: item.name, img: item.img };
  const max = Math.min(20, item.max);

  useEffect(() => {
    const sync = () => setQty(readCart().items.find((i) => i.id === item.id && i.type === item.type)?.qty ?? 0);
    sync();
    return onCartChange(sync);
  }, [item.id, item.type]);

  if (max <= 0) return null;

  const stop = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
  const add = (e: MouseEvent<HTMLButtonElement>) => {
    stop(e);
    if (qty >= max) return;
    const btn = e.currentTarget;
    flyToBooking(btn, item.type === 'kit' ? 'kit' : item.category, () => {
      const n = cartCount(readCart());
      bookingToast(`${item.name} added · ${n} ${n === 1 ? 'item' : 'items'} in your booking`);
    });
    setCartQty(ref, qty + 1);
  };
  const remove = (e: MouseEvent) => { stop(e); setCartQty(ref, qty - 1); };

  if (!qty) {
    return (
      <button type="button" onClick={add} aria-label={`Add ${item.name} to booking`}
        className="h-[38px] w-full sm:w-auto px-3.5 rounded-full bg-brand text-night font-bold text-[13px] inline-flex items-center justify-center gap-1 hover:brightness-95 active:scale-95 transition-transform">
        <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        <span>Add</span>
      </button>
    );
  }
  return (
    <div className="h-[38px] w-full sm:w-auto rounded-full border-[1.5px] border-brand-ink dark:border-brand bg-surface flex sm:inline-flex items-center justify-between" role="group" aria-label={`${item.name} in booking`}>
      <button type="button" onClick={remove} className="size-[34px] text-lg font-bold leading-none" aria-label={`Remove one ${item.name}`}>−</button>
      <span className="min-w-4 text-center text-sm font-bold" aria-live="polite">{qty}</span>
      <button type="button" onClick={add} disabled={qty >= max} className="size-[34px] text-lg font-bold leading-none disabled:opacity-30" aria-label={`Add one more ${item.name}`}>+</button>
    </div>
  );
}
