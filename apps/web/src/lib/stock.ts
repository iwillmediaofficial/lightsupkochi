/** Live stock shared between the product page's stock line and its Add to booking button. */
declare global {
  interface Window { __lukStock?: Record<string, number> }
}

export const stockText = (n: number) =>
  n > 0 ? `● ${n} ${n === 1 ? 'unit' : 'units'} in our inventory` : '● Currently unavailable, ask us for the next free date';

export function setLiveStock(id: string, units: number) {
  (window.__lukStock ??= {})[id] = units;
  window.dispatchEvent(new CustomEvent('luk:stock', { detail: { id, units } }));
}

/** Calls back with the live count once it has loaded (straight away if it already has). */
export function onLiveStock(id: string, cb: (units: number) => void) {
  const known = window.__lukStock?.[id];
  if (known !== undefined) cb(known);
  const h = (e: Event) => {
    const d = (e as CustomEvent<{ id: string; units: number }>).detail;
    if (d.id === id) cb(d.units);
  };
  window.addEventListener('luk:stock', h);
  return () => window.removeEventListener('luk:stock', h);
}
