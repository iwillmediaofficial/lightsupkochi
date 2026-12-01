import { useQuery } from '@tanstack/react-query';
import { supabase, type Me } from '../../../lib/supabase';
import { fmtWhen } from '../../../lib/cart';
import { PageHeader, Stat, Loading, inr } from '../ui';

async function count(table: string, filter?: (q: any) => any) {
  let q = supabase().from(table).select('*', { count: 'exact', head: true });
  if (filter) q = filter(q);
  const { count: c, error } = await q;
  if (error) throw error;
  return c ?? 0;
}

type B = { id: string; ref: string; status: string; pickup_at: string; return_at: string; total: number; customer: { full_name: string | null; phone: string | null } | null };
const SEL = 'id, ref, status, pickup_at, return_at, total, customer:profiles!bookings_customer_id_fkey(full_name, phone)';

export default function Dashboard({ me }: { me: Me }) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 86400_000);
  const nowIso = new Date().toISOString();

  const stats = useQuery({
    queryKey: ['dashboard-stats'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const [pendingBookings, activeBookings, pendingIds, customers, products] = await Promise.all([
        count('bookings', (q) => q.eq('status', 'pending')),
        count('bookings', (q) => q.eq('status', 'active')),
        count('id_documents', (q) => q.eq('status', 'pending')),
        count('profiles', (q) => q.eq('role', 'customer')),
        count('products'),
      ]);
      return { pendingBookings, activeBookings, pendingIds, customers, products };
    },
  });

  const agenda = useQuery({
    queryKey: ['dashboard-agenda', start.toDateString()],
    refetchInterval: 60_000,
    queryFn: async () => {
      const sb = supabase();
      const [pickups, returns, overdue, pending] = await Promise.all([
        sb.from('bookings').select(SEL).eq('status', 'approved').lt('pickup_at', end.toISOString()).order('pickup_at'),
        sb.from('bookings').select(SEL).eq('status', 'active').gte('return_at', nowIso).lt('return_at', end.toISOString()).order('return_at'),
        sb.from('booking_items').select('due_at, booking:bookings!inner(' + SEL + ')').eq('status', 'out').is('parent_item_id', null).lt('due_at', nowIso).order('due_at'),
        sb.from('bookings').select(SEL).eq('status', 'pending').order('created_at').limit(8),
      ]);
      const od = new Map<string, B & { due: string }>();
      (overdue.data as unknown as { due_at: string; booking: B }[] | null)?.forEach((r) => { if (!od.has(r.booking.id)) od.set(r.booking.id, { ...r.booking, due: r.due_at }); });
      return { pickups: (pickups.data ?? []) as unknown as B[], returns: (returns.data ?? []) as unknown as B[], overdue: [...od.values()], pending: (pending.data ?? []) as unknown as B[] };
    },
  });

  const v = (n?: number) => (stats.isLoading ? '…' : (n ?? '—'));
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const a = agenda.data;

  return (
    <>
      <PageHeader title={`${greet}, ${me.full_name?.split(' ')[0] ?? 'there'}`} sub="Here is what needs attention today."
        actions={<><a href="#/walk-in" className="btn-primary">+ Walk-in booking</a><a href="#/calendar" className="btn-outline">Availability</a></>} />
      <div className="grid gap-4 grid-cols-2 xl:grid-cols-5">
        <Stat label="Waiting for approval" value={v(stats.data?.pendingBookings)} href="#/bookings" />
        <Stat label="Out now" value={v(stats.data?.activeBookings)} hint={a?.overdue.length ? `${a.overdue.length} overdue` : undefined} />
        <Stat label="IDs to verify" value={v(stats.data?.pendingIds)} href="#/customers" />
        <Stat label="Customers" value={v(stats.data?.customers)} href="#/customers" />
        <Stat label="Products" value={v(stats.data?.products)} href="#/products" />
      </div>

      {agenda.isLoading ? <Loading /> : a && (
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          {a.overdue.length > 0 && <List title="⚠ Overdue returns" tone="bad" rows={a.overdue} sub={(b) => `was due ${fmtWhen((b as B & { due: string }).due)}`} />}
          <List title="Pickups due (today and missed)" rows={a.pickups} empty="No pickups scheduled." sub={(b) => `pickup ${fmtWhen(b.pickup_at)}`} />
          <List title="Returns due today" rows={a.returns} empty="No returns due later today." sub={(b) => `due ${fmtWhen(b.return_at)}`} />
          <List title="Waiting for approval" rows={a.pending} empty="Nothing waiting. 🎉" sub={(b) => `${fmtWhen(b.pickup_at)} → ${fmtWhen(b.return_at)}`} />
        </div>
      )}
    </>
  );
}

function List({ title, rows, sub, empty, tone }: { title: string; rows: B[]; sub: (b: B) => string; empty?: string; tone?: 'bad' }) {
  return (
    <section className={`card overflow-hidden ${tone === 'bad' ? 'border-bad/50' : ''}`}>
      <h2 className={`px-5 py-3 border-b border-line font-bold ${tone === 'bad' ? 'text-bad' : ''}`}>{title} <span className="text-dim font-normal">· {rows.length}</span></h2>
      {!rows.length ? <p className="px-5 py-4 text-sm text-dim">{empty}</p> : (
        <ul className="divide-y divide-line">
          {rows.map((b) => (
            <li key={b.id}><a href={`#/bookings/${b.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-soft/50">
              <span className="font-mono text-sm font-bold">{b.ref.slice(-5)}</span>
              <span className="flex-1 min-w-0"><span className="block font-semibold truncate">{b.customer?.full_name}</span><span className="block text-xs text-dim">{sub(b)}</span></span>
              <span className="text-sm font-semibold">{inr(b.total)}</span>
            </a></li>
          ))}
        </ul>
      )}
    </section>
  );
}
