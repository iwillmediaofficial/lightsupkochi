import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useToast } from './ui';

/** Short two-tone chime with Web Audio (no sound file to download). */
function chime() {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.type = 'sine';
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.32);
    });
    setTimeout(() => ctx.close(), 1000);
  } catch {
    /* audio blocked until the first click: ignore */
  }
}

function notify(title: string, body: string, hash: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
  const n = new Notification(title, { body, icon: '/brand/icon-192.png', tag: hash });
  n.onclick = () => { window.focus(); location.hash = hash; n.close(); };
}

/**
 * Live admin alerts over Supabase Realtime: new online bookings and extension requests
 * ring a chime, show a toast, a desktop notification (when the tab is in the background)
 * and refresh the lists. Row-level security still applies to what is received.
 */
export default function LiveAlerts() {
  const qc = useQueryClient();
  const toast = useToast();

  useEffect(() => {
    const ch = supabase()
      .channel('admin-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bookings' }, (p) => {
        const b = p.new as { id: string; ref: string; source: string; total: number };
        qc.invalidateQueries();
        if (b.source !== 'online') return;
        chime();
        toast(`🔔 New booking ${b.ref} waiting for approval`);
        notify('New booking', `${b.ref} · ₹${Math.round(b.total).toLocaleString('en-IN')}`, `#/bookings/${b.id}`);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'extension_requests' }, (p) => {
        const r = p.new as { booking_id: string; extra_amount: number };
        qc.invalidateQueries();
        chime();
        toast('🔔 New extension request');
        notify('Extension request', `Extra ₹${Math.round(r.extra_amount).toLocaleString('en-IN')}`, `#/bookings/${r.booking_id}`);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'bookings' }, () => qc.invalidateQueries({ queryKey: ['nav-counts'] }))
      .subscribe();
    return () => { supabase().removeChannel(ch); };
  }, [qc, toast]);

  return null;
}

/** Counts shown as badges in the sidebar. */
export function useNavCounts() {
  return useQuery({
    queryKey: ['nav-counts'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const [b, e] = await Promise.all([
        supabase().from('bookings').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
        supabase().from('extension_requests').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
      ]);
      return { bookings: b.count ?? 0, extensions: e.count ?? 0 } as Record<string, number>;
    },
  });
}

/** One-click opt-in for desktop notifications (browsers require a click). */
export function DesktopAlertsButton() {
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'denied'));
  if (perm !== 'default') return null;
  return (
    <button className="btn btn-sm w-full mt-2 bg-brand/15 text-brand hover:bg-brand/25" onClick={async () => { setPerm(await Notification.requestPermission()); chime(); }}>
      🔔 Turn on desktop alerts
    </button>
  );
}
