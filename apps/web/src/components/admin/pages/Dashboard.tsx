import { useQuery } from '@tanstack/react-query';
import { supabase, type Me } from '../../../lib/supabase';
import { PageHeader, Stat } from '../ui';

async function count(table: string, filter?: (q: any) => any) {
  let q = supabase().from(table).select('*', { count: 'exact', head: true });
  if (filter) q = filter(q);
  const { count: c, error } = await q;
  if (error) throw error;
  return c ?? 0;
}

export default function Dashboard({ me }: { me: Me }) {
  const stats = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: async () => {
      const [products, customers, pendingIds, pendingBookings, activeBookings] = await Promise.all([
        count('products'),
        count('profiles', (q) => q.eq('role', 'customer')),
        count('id_documents', (q) => q.eq('status', 'pending')),
        count('bookings', (q) => q.eq('status', 'pending')),
        count('bookings', (q) => q.eq('status', 'active')),
      ]);
      return { products, customers, pendingIds, pendingBookings, activeBookings };
    },
  });
  const v = (n?: number) => (stats.isLoading ? '…' : (n ?? '—'));
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <PageHeader title={`${greet}, ${me.full_name?.split(' ')[0] ?? 'there'}`} sub="Here is what needs attention today." />
      <div className="grid gap-4 grid-cols-2 xl:grid-cols-5">
        <Stat label="Pending bookings" value={v(stats.data?.pendingBookings)} hint="Waiting for approval" />
        <Stat label="Out now" value={v(stats.data?.activeBookings)} hint="Active rentals" />
        <Stat label="IDs to verify" value={v(stats.data?.pendingIds)} />
        <Stat label="Customers" value={v(stats.data?.customers)} />
        <Stat label="Products" value={v(stats.data?.products)} />
      </div>
      <div className="mt-8 card p-6">
        <h2 className="font-bold text-lg">Build progress</h2>
        <p className="mt-2 text-sm text-dim leading-relaxed">
          Phases 1–3 are live: accounts and staff, the full catalog, pricing rules and coupons, and online booking
          (customers upload their ID once, then book in one step). Bookings arrive under Bookings → “Waiting for approval”.
          Approve, walk-in, pickup, return and rental slips arrive in Phase 4.
        </p>
      </div>
    </>
  );
}
