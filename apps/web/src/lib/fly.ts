/**
 * "Added to booking" feedback: a small dot flies from the tapped button to the header
 * booking (calendar) icon, which bumps when it lands; then a toast links to /book.
 * The cart is written immediately (nothing is lost if the user navigates mid-flight);
 * the header count waits for the dot via `inFlight()`.
 */

export const LAND_EVENT = 'luk-cart-land';
let flying = 0;
export const inFlight = () => flying;

export const ICONS: Record<string, string[]> = {
  all: ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
  cameras: ['M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z', 'M8 13a4 4 0 1 0 8 0a4 4 0 1 0-8 0'],
  lenses: ['M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0', 'M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0'],
  lighting: ['M9 18h6M10 22h4', 'M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z'],
  cinema: ['M2 7h14v10H2z', 'M16 10l6-3v10l-6-3'],
  audio: ['M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z', 'M19 10v2a7 7 0 0 1-14 0v-2M12 19v3'],
  kit: ['M4 7h16v13H4zM9 7V4h6v3'],
  other: ['M21 8l-9-5-9 5v8l9 5 9-5z', 'M3 8l9 5 9-5M12 13v8'],
};
export const iconPaths = (key: string | null | undefined) => ICONS[key ?? ''] ?? ICONS.other;
const icon = (key: string | null | undefined) =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(ICONS[key ?? ''] ?? ICONS.other).map((d) => `<path d="${d}"/>`).join('')}</svg>`;

const land = () => window.dispatchEvent(new CustomEvent(LAND_EVENT));

/** Call BEFORE writing the cart, so the header holds the new count until the dot lands. */
export function flyToBooking(from: Element, category?: string | null, done?: () => void) {
  const target = document.querySelector('[data-cart-target]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const t = target?.getBoundingClientRect();
  const s = from.getBoundingClientRect();
  if (reduce || !t || !t.width || typeof document.body.animate !== 'function') {
    queueMicrotask(() => { land(); done?.(); });
    return;
  }
  flying++;
  const a = { x: s.left + s.width / 2, y: s.top + s.height / 2 };
  const b = { x: t.left + t.width / 2, y: t.top + t.height / 2 };
  const c = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 90 }; // arc control point

  const dot = document.createElement('div');
  dot.className = 'fixed left-0 top-0 z-[100] -ml-[15px] -mt-[15px] size-[30px] rounded-full bg-brand text-night grid place-items-center pointer-events-none ring-[3px] ring-bg';
  dot.innerHTML = icon(category);
  document.body.appendChild(dot);

  const frames: Keyframe[] = [];
  for (let i = 0; i <= 24; i++) {
    const k = i / 24, m = 1 - k;
    const x = m * m * a.x + 2 * m * k * c.x + k * k * b.x;
    const y = m * m * a.y + 2 * m * k * c.y + k * k * b.y;
    const scale = k < 0.15 ? 0.4 + k * 4 : 1 - (k - 0.15) * 0.7;
    frames.push({ transform: `translate(${x}px, ${y}px) scale(${scale.toFixed(2)})`, opacity: k > 0.92 ? (1 - k) * 12 : 1 });
  }
  const finish = () => { dot.remove(); flying = Math.max(0, flying - 1); land(); done?.(); };
  const anim = dot.animate(frames, { duration: 650, easing: 'cubic-bezier(.5,0,.75,1)', fill: 'forwards' });
  anim.onfinish = finish;
  anim.oncancel = finish;
}

/* ---------- toast ---------- */
let toastEl: HTMLDivElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function bookingToast(text: string) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.setAttribute('role', 'status');
    toastEl.className = 'fixed z-[90] left-1/2 bottom-5 -translate-x-1/2 w-[min(92vw,420px)] rounded-2xl bg-night text-[#e6f2dd] px-4 py-3 flex items-center gap-3 text-sm shadow-lg transition-all duration-200 opacity-0 translate-y-2 pointer-events-none';
    toastEl.innerHTML = '<span class="text-brand text-lg leading-none" aria-hidden="true">✓</span><span class="flex-1" data-msg></span><a href="/book" class="font-bold text-brand whitespace-nowrap hover:underline">Choose dates →</a>';
    document.body.appendChild(toastEl);
  }
  toastEl.querySelector('[data-msg]')!.textContent = text;
  toastEl.classList.remove('opacity-0', 'translate-y-2', 'pointer-events-none');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl?.classList.add('opacity-0', 'translate-y-2', 'pointer-events-none'), 4000);
}
