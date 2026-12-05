import { useEffect, useState } from 'react';
import { addToCart, readCart, onCartChange } from '../../lib/cart';
import type { Img } from '../../lib/catalog';
import { onLiveStock } from '../../lib/stock';

type Props = { type: 'product' | 'kit'; id: string; slug: string; name: string; img: Img; disabled?: boolean };

export default function AddToCart(p: Props) {
  const [qty, setQty] = useState(1);
  const [inCart, setInCart] = useState(0);
  // products: the live stock count replaces the one baked into the cached page
  const [live, setLive] = useState<number | undefined>(undefined);
  useEffect(() => (p.type === 'product' ? onLiveStock(p.id, setLive) : undefined), [p.id, p.type]);
  const disabled = live !== undefined ? live === 0 : p.disabled;

  useEffect(() => {
    const sync = () => setInCart(readCart().items.find((i) => i.id === p.id && i.type === p.type)?.qty ?? 0);
    sync();
    return onCartChange(sync);
  }, [p.id, p.type]);

  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <div className="flex items-center rounded-xl border border-line bg-bg" role="group" aria-label="Quantity">
          <button type="button" className="h-12 w-11 text-lg font-bold disabled:opacity-30" disabled={qty <= 1} onClick={() => setQty((q) => q - 1)} aria-label="Fewer">−</button>
          <span className="w-8 text-center font-bold" aria-live="polite">{qty}</span>
          <button type="button" className="h-12 w-11 text-lg font-bold disabled:opacity-30" disabled={qty >= 10} onClick={() => setQty((q) => q + 1)} aria-label="More">+</button>
        </div>
        <button
          type="button"
          className="btn-primary h-12 flex-1 text-[15px]"
          disabled={disabled}
          onClick={() => {
            addToCart({ type: p.type, id: p.id, slug: p.slug, name: p.name, img: p.img }, qty);
            setQty(1);
          }}
        >
          Add to booking
        </button>
      </div>
      {inCart > 0 && (
        <a href="/book" className="btn-dark h-12 text-[15px]">
          ✓ {inCart} in your booking. Choose dates →
        </a>
      )}
    </div>
  );
}
