import { useEffect, useRef, useState } from 'react';
import { readCart, cartCount, onCartChange } from '../../lib/cart';
import { inFlight, LAND_EVENT } from '../../lib/fly';

/** Header "Booking" button with item count. Tiny: no Supabase, just localStorage. */
export default function CartButton() {
  const [n, setN] = useState(0);
  const el = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // while a quick-add dot is in the air, show the count it will land on, not yet
    const sync = () => setN(Math.max(0, cartCount(readCart()) - inFlight()));
    const landed = () => {
      sync();
      el.current?.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.18) rotate(-6deg)' }, { transform: 'scale(.95)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'ease-out' });
    };
    sync();
    window.addEventListener(LAND_EVENT, landed);
    const off = onCartChange(sync);
    return () => { off(); window.removeEventListener(LAND_EVENT, landed); };
  }, []);
  return (
    <a ref={el} data-cart-target href="/book" className="btn-outline relative w-11 px-0" aria-label={n ? `Your booking, ${n} items` : 'Your booking'}>
      <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z" />
      </svg>
      {n > 0 && <span className="absolute -right-1.5 -top-1.5 min-w-5 h-5 px-1 rounded-full bg-brand text-night text-[11px] font-extrabold grid place-items-center">{n}</span>}
    </a>
  );
}
