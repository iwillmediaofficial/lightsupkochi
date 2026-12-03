import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ListSkeleton } from '../Skeleton';

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div>
        <h1 className="text-2xl lg:text-3xl font-bold">{title}</h1>
        {sub && <p className="mt-1 text-sm text-dim">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card p-10 text-center text-dim text-sm">{children}</div>;
}

/** skeleton rows in place of a spinner (see components/Skeleton.tsx) */
export function Loading({ label = 'Loading…', rows = 5 }: { label?: string; rows?: number }) {
  return <ListSkeleton rows={rows} label={label} />;
}

export function ErrorBox({ error }: { error: unknown }) {
  const text = (error as { message?: string })?.message ?? String(error);
  return <div role="alert" className="rounded-xl bg-bad/10 text-bad text-sm px-4 py-3">{text}</div>;
}

export function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: string; href?: string }) {
  const body = (
    <>
      <p className="text-xs font-bold uppercase tracking-[0.12em] text-dim">{label}</p>
      <p className="mt-2 font-display text-3xl font-bold">{value}</p>
      {hint && <p className="mt-1 text-xs text-dim">{hint}</p>}
    </>
  );
  return href ? (
    <a href={href} className="card p-5 hover:border-ink transition-colors">{body}</a>
  ) : (
    <div className="card p-5">{body}</div>
  );
}

/* ---------- toasts ---------- */
type Toast = { id: number; text: string; ok: boolean };
const ToastCtx = createContext<(text: string, ok?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, ok = true) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, ok }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 space-y-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`rounded-xl px-4 py-3 text-sm font-semibold shadow-card ${t.ok ? 'bg-night text-white' : 'bg-bad text-white dark:text-night'}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/* ---------- modal ---------- */
export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4 bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`card w-full ${wide ? 'max-w-3xl' : 'max-w-md'} max-h-[90dvh] overflow-y-auto p-6 shadow-card`}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button className="btn-ghost btn-sm w-9 px-0" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="inline-flex items-center gap-3 cursor-pointer select-none">
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 rounded-full transition-colors ${checked ? 'bg-brand' : 'bg-line'} disabled:opacity-60`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
      <span className="text-sm font-semibold">{label}</span>
    </label>
  );
}

export const inr = (n: number | null | undefined) =>
  n == null ? '—' : (Number(n) < 0 ? '− ' : '') + '₹' + Math.abs(Math.round(Number(n))).toLocaleString('en-IN');

/** "i" button: the best upload size for a photo. Opens on click or tap (works on phones); Esc or a click outside closes it. */
export function ImageSizeInfo({ label, best, min, ratio, aspect, shape, note }: { label: string; best: string; min: string; ratio: string; aspect: string; shape: string; note?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    // place it under the button, kept inside the page content (never under the sidebar or off screen)
    const place = () => {
      const b = box.current?.querySelector('button')?.getBoundingClientRect();
      if (!b) return;
      const area = box.current?.closest('main')?.getBoundingClientRect();
      const minL = Math.max(16, area?.left ?? 0), maxR = Math.min(innerWidth - 16, area?.right ?? innerWidth);
      const width = Math.min(320, maxR - minL);
      const left = Math.min(Math.max(b.left, minL), maxR - width);
      setPos({ left, top: b.bottom + 8, width });
    };
    place();
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc);
      removeEventListener('resize', place); removeEventListener('scroll', place, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" className="btn-outline btn-sm gap-2" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span className="grid place-items-center size-5 rounded-full border-[1.5px] border-current text-[11px] font-bold italic font-serif leading-none" aria-hidden="true">i</span>
        {label}
      </button>
      {open && pos && (
        <div id={id} role="dialog" aria-label={label} style={{ left: pos.left, top: pos.top, width: pos.width }} className="fixed z-50 card p-4 shadow-xl text-sm">
          <p className="font-bold">Best size: {best} px</p>
          <p className="mt-1 text-dim">{shape}</p>
          <div className={`mt-3 ${aspect} rounded-lg border-2 border-dashed border-line grid place-items-center text-xs text-dim`}>{ratio}</div>
          <ul className="mt-3 space-y-1.5 text-dim list-disc pl-4">
            <li>Smallest: <b className="text-ink">{min} px</b>. Smaller photos look soft on large screens.</li>
            <li>Other shapes are cropped from the middle, so keep the gear in the centre.</li>
            {note && <li>{note}</li>}
            <li>JPG, PNG or WebP. Big files are fine: the site makes smaller versions for each screen.</li>
          </ul>
        </div>
      )}
    </div>
  );
}
