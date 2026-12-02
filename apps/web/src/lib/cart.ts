/**
 * Booking cart, stored in the browser (works before login, survives reloads).
 * Prices are never stored here: the server quotes the cart every time.
 */
import type { Img } from './catalog';

export type CartItem = { type: 'product' | 'kit'; id: string; slug: string; name: string; img: Img; qty: number };
export type Cart = { items: CartItem[]; start: string | null; end: string | null; coupon: string };

const KEY = 'luk-cart';
const EVENT = 'luk-cart';
const EMPTY: Cart = { items: [], start: null, end: null, coupon: '' };

export function readCart(): Cart {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return c && Array.isArray(c.items) ? { ...EMPTY, ...c } : { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

export function writeCart(c: Cart) {
  localStorage.setItem(KEY, JSON.stringify(c));
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function addToCart(item: Omit<CartItem, 'qty'>, qty = 1) {
  const c = readCart();
  const found = c.items.find((i) => i.id === item.id && i.type === item.type);
  if (found) found.qty = Math.min(20, found.qty + qty);
  else c.items.push({ ...item, qty });
  writeCart(c);
}

/** Set an item's quantity (0 removes it). */
export function setCartQty(item: Omit<CartItem, 'qty'>, qty: number) {
  const c = readCart();
  const found = c.items.find((i) => i.id === item.id && i.type === item.type);
  if (qty <= 0) c.items = c.items.filter((i) => i !== found);
  else if (found) found.qty = Math.min(20, qty);
  else c.items.push({ ...item, qty: Math.min(20, qty) });
  writeCart(c);
}

export function clearCart() {
  writeCart({ ...EMPTY });
}

export const cartCount = (c: Cart) => c.items.reduce((s, i) => s + i.qty, 0);

export function onCartChange(fn: () => void) {
  const h = () => fn();
  window.addEventListener(EVENT, h);
  window.addEventListener('storage', h);
  return () => {
    window.removeEventListener(EVENT, h);
    window.removeEventListener('storage', h);
  };
}

/* ---------- date helpers (customers are in India; inputs use local time) ---------- */

/** "2026-12-02T10:00" for <input type="datetime-local"> */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Next full hour from now (+1 h lead time) */
export function defaultStart(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 2);
  return d;
}

export const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function fmtDuration(hours: number) {
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return [d ? `${d} day${d > 1 ? 's' : ''}` : '', h ? `${h} hour${h > 1 ? 's' : ''}` : ''].filter(Boolean).join(' ') || '0 hours';
}
