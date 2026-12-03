/**
 * Skeleton loading shapes: grey blocks laid out like the content that is about to appear.
 * Plain markup, so Astro can also render them as static fallbacks (no hydration needed).
 * Each skeleton is one status region that screen readers announce as "Loading…".
 */
import type { ReactNode } from 'react';

export function Skel({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`skel ${className}`} />;
}

function Region({ label = 'Loading…', className = '', children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** a card of list rows: admin lists and any generic loading */
export function ListSkeleton({ rows = 5, label }: { rows?: number; label?: string }) {
  return (
    <Region label={label} className="card divide-y divide-line">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 p-4">
          <Skel className="size-10 rounded-xl shrink-0" />
          <div className="flex-1 space-y-2">
            <Skel className={`h-3.5 ${i % 2 ? 'w-2/5' : 'w-1/2'}`} />
            <Skel className={`h-3 ${i % 3 ? 'w-1/3' : 'w-1/4'}`} />
          </div>
          <Skel className="h-6 w-16 rounded-full hidden sm:block" />
        </div>
      ))}
    </Region>
  );
}

/** My account: greeting, contact form card and the side cards */
export function AccountSkeleton() {
  return (
    <Region label="Loading your account…" className="wrap py-10 lg:py-14">
      <Skel className="h-3 w-24" />
      <Skel className="mt-3 h-9 w-56" />
      <Skel className="mt-3 h-4 w-44" />
      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_380px] items-start">
        <div className="card p-6 lg:p-8">
          <Skel className="h-5 w-40" />
          <Skel className="mt-3 h-3.5 w-3/4" />
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {[2, 1, 1, 2, 1, 1].map((span, i) => (
              <div key={i} className={span === 2 ? 'sm:col-span-2' : ''}>
                <Skel className="h-3 w-20" />
                <Skel className="mt-2 h-11 rounded-xl" />
              </div>
            ))}
          </div>
          <Skel className="mt-6 h-11 w-36 rounded-xl" />
        </div>
        <div className="space-y-6">
          <div className="card p-6">
            <div className="flex items-center justify-between"><Skel className="h-5 w-32" /><Skel className="h-5 w-16 rounded-full" /></div>
            <Skel className="mt-4 h-3.5 w-full" />
            <Skel className="mt-2 h-3.5 w-4/5" />
          </div>
          <div className="card p-6">
            <Skel className="h-5 w-28" />
            <Skel className="mt-4 h-3.5 w-full" />
            <Skel className="mt-2 h-3.5 w-2/3" />
          </div>
        </div>
      </div>
    </Region>
  );
}

/** My bookings: booking cards (ref + status, items, dates, total) */
export function BookingsSkeleton({ count = 2 }: { count?: number }) {
  return (
    <Region label="Loading bookings…" className="space-y-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card p-5 flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2"><Skel className="h-4 w-28" /><Skel className="h-5 w-20 rounded-full" /></div>
            <Skel className="mt-3 h-4 w-3/4" />
            <Skel className="mt-2 h-3.5 w-1/2" />
          </div>
          <div className="flex flex-col items-end gap-2"><Skel className="h-6 w-20" /><Skel className="h-3 w-14" /></div>
        </div>
      ))}
    </Region>
  );
}

/** Booking page: heading, time pickers and items on the left, summary on the right */
export function BookSkeleton() {
  return (
    <Region label="Loading your booking…" className="wrap py-10">
      <Skel className="h-3 w-24" />
      <Skel className="mt-3 h-9 w-64" />
      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_400px] items-start">
        <div className="space-y-6">
          <div className="card p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              {[0, 1].map((i) => (
                <div key={i}><Skel className="h-3 w-16" /><Skel className="mt-2 h-11 rounded-xl" /></div>
              ))}
            </div>
          </div>
          <div className="card divide-y divide-line">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 p-4">
                <Skel className="size-16 rounded-xl shrink-0" />
                <div className="flex-1 space-y-2"><Skel className="h-4 w-1/2" /><Skel className="h-3 w-1/3" /></div>
                <Skel className="h-5 w-16" />
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-6">
          <div className="card p-6">
            <Skel className="h-5 w-32" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="mt-4 flex justify-between"><Skel className="h-3.5 w-28" /><Skel className="h-3.5 w-16" /></div>
            ))}
            <div className="mt-5 pt-4 border-t border-line flex justify-between items-end"><Skel className="h-4 w-14" /><Skel className="h-8 w-28" /></div>
          </div>
          <CheckoutSkeleton />
        </div>
      </div>
    </Region>
  );
}

/** the checkout card while the session or the customer's details load */
export function CheckoutSkeleton({ bare = false }: { bare?: boolean }) {
  const body = (
    <>
      <Skel className="h-5 w-36" />
      <Skel className="mt-3 h-3.5 w-full" />
      <Skel className="mt-2 h-3.5 w-3/4" />
      <Skel className="mt-5 h-12 rounded-xl" />
    </>
  );
  return bare ? <Region label="Loading your details…">{body}</Region> : <div className="card p-6">{body}</div>;
}

/** Admin: dark sidebar and a page of content, while access is checked */
export function AdminShellSkeleton() {
  return (
    <Region label="Loading admin…" className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr]">
      <div className="hidden lg:flex flex-col bg-night h-dvh sticky top-0">
        <div className="h-16 px-5 flex items-center border-b border-white/10"><span className="h-7 w-32 rounded-lg bg-white/10" /></div>
        <div className="p-3 space-y-2">
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className="block h-9 rounded-lg bg-white/[0.06]" style={{ width: `${70 + ((i * 13) % 25)}%` }} />
          ))}
        </div>
      </div>
      <div className="min-w-0">
        <div className="lg:hidden h-14 border-b border-line flex items-center gap-3 px-4"><Skel className="size-9 rounded-lg" /><Skel className="h-4 w-28" /></div>
        <div className="p-4 sm:p-6 lg:p-10 max-w-[1280px]">
          <Skel className="h-8 w-48" />
          <Skel className="mt-3 h-4 w-72 max-w-full" />
          <div className="mt-8 grid gap-4 grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="card p-5"><Skel className="h-3 w-20" /><Skel className="mt-3 h-8 w-16" /></div>
            ))}
          </div>
          <div className="mt-8"><ListSkeleton rows={4} label="" /></div>
        </div>
      </div>
    </Region>
  );
}
