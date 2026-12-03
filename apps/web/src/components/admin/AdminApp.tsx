import { useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { supabase, fetchMe, atLeast, markGoogleSignedOut, type AppRole, type Me } from '../../lib/supabase';
import { ToastProvider, Loading } from './ui';
import Dashboard from './pages/Dashboard';
import Staff from './pages/Staff';
import Settings from './pages/Settings';
import AuditLog from './pages/AuditLog';
import Products from './pages/Products';
import Categories from './pages/Categories';
import Kits from './pages/Kits';
import Inventory from './pages/Inventory';
import Bookings from './pages/Bookings';
import Pricing from './pages/Pricing';
import WalkIn from './pages/WalkIn';
import Customers from './pages/Customers';
import Calendar from './pages/Calendar';
import Extensions from './pages/Extensions';
import Reports from './pages/Reports';
import LiveAlerts, { useNavCounts, DesktopAlertsButton } from './LiveAlerts';

/**
 * Admin single-page app. Served as ONE static file (/admin) with hash routes
 * (#/staff, #/settings …) so it costs no server requests to load.
 * Every query is still enforced by row-level security in the database.
 */

type Route = { path: string; label: string; min: AppRole; icon: ReactNode; page?: (p: { me: Me; sub: string }) => ReactNode; soon?: string };

const I = (d: string) => (
  <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

export const ROUTES: Route[] = [
  { path: '', label: 'Dashboard', min: 'staff', icon: I('M3 12l9-9 9 9M5 10v10h14V10'), page: ({ me }) => <Dashboard me={me} /> },
  { path: 'bookings', label: 'Bookings', min: 'staff', icon: I('M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z'), page: ({ me, sub }) => <Bookings me={me} sub={sub} /> },
  { path: 'extensions', label: 'Extensions', min: 'staff', icon: I('M12 8v4l3 3M21 12a9 9 0 11-18 0 9 9 0 0118 0z'), page: () => <Extensions /> },
  { path: 'walk-in', label: 'Walk-in booking', min: 'staff', icon: I('M12 5v14M5 12h14'), page: ({ me }) => <WalkIn me={me} /> },
  { path: 'calendar', label: 'Availability', min: 'staff', icon: I('M4 6h16M4 12h16M4 18h10'), page: () => <Calendar /> },
  { path: 'products', label: 'Products', min: 'staff', icon: I('M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7L12 12l8.7-5M12 22V12'), page: ({ me, sub }) => <Products me={me} sub={sub} /> },
  { path: 'kits', label: 'Kits', min: 'staff', icon: I('M4 7h16v13H4zM9 7V4h6v3'), page: ({ me, sub }) => <Kits me={me} sub={sub} /> },
  { path: 'inventory', label: 'Units & stock', min: 'staff', icon: I('M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'), page: ({ me }) => <Inventory me={me} /> },
  { path: 'categories', label: 'Categories', min: 'manager', icon: I('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM17.5 13v7M14 16.5h7'), page: () => <Categories /> },
  { path: 'pricing', label: 'Offers & coupons', min: 'manager', icon: I('M20 12l-8 8-9-9V3h8z M7.5 7.5h.01'), page: () => <Pricing /> },
  { path: 'customers', label: 'Customers', min: 'staff', icon: I('M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8'), page: ({ me, sub }) => <Customers me={me} sub={sub} /> },
  { path: 'reports', label: 'Reports', min: 'owner', icon: I('M3 3v18h18M7 15l4-4 3 3 5-6'), page: () => <Reports /> },
  { path: 'staff', label: 'Staff', min: 'owner', icon: I('M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0'), page: () => <Staff /> },
  { path: 'settings', label: 'Settings', min: 'staff', icon: I('M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z'), page: ({ me }) => <Settings me={me} /> },
  { path: 'audit', label: 'Audit log', min: 'owner', icon: I('M9 12h6M9 16h6M9 8h6M5 3h14v18H5z'), page: () => <AuditLog /> },
];

const currentPath = () => location.hash.replace(/^#\/?/, '').split('?')[0];

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } },
});

export default function AdminApp() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [path, setPath] = useState(currentPath());
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    fetchMe()
      .then((m) => {
        if (!m) return location.replace(`/login?next=${encodeURIComponent('/admin')}`);
        localStorage.setItem('luk-role', m.role);
        setMe(m);
      })
      .catch(() => setMe(null));
    const onHash = () => {
      setPath(currentPath());
      setNavOpen(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    // Log out everywhere if the session ends (e.g. token revoked)
    const { data } = supabase().auth.onAuthStateChange((e) => e === 'SIGNED_OUT' && location.replace('/login'));
    return () => {
      window.removeEventListener('hashchange', onHash);
      data.subscription.unsubscribe();
    };
  }, []);

  if (me === undefined) return <div className="min-h-dvh grid place-items-center"><Loading label="Checking access…" /></div>;
  if (!me || !me.is_active || !atLeast(me.role, 'staff'))
    return (
      <div className="min-h-dvh grid place-items-center p-6 text-center">
        <div>
          <h1 className="text-2xl font-bold">Staff only</h1>
          <p className="mt-2 text-dim">This area is for Lights Up Kochi staff. Ask the owner to invite you.</p>
          <a href="/" className="btn-dark mt-6">Back to site</a>
        </div>
      </div>
    );

  const visible = ROUTES.filter((r) => atLeast(me.role, r.min));
  const route =
    visible.find((r) => r.path === path) ??
    visible.find((r) => r.path && !r.soon && path.startsWith(r.path + '/')) ??
    visible[0];
  const sub = route.path && path.startsWith(route.path + '/') ? path.slice(route.path.length + 1) : '';

  async function logout() {
    markGoogleSignedOut();
    await supabase().auth.signOut();
    localStorage.removeItem('luk-role');
    location.replace('/login');
  }

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <LiveAlerts />
        <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr]">
          {/* sidebar */}
          <aside className={`fixed inset-y-0 left-0 z-40 w-[248px] bg-night text-[#cdd8cb] flex flex-col transition-transform lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
            <a href="#/" className="px-5 h-16 flex items-center border-b border-white/10">
              <img src="/brand/logo-light-480.webp" alt="Lights Up Kochi" className="h-8 w-auto" />
            </a>
            <SideNav visible={visible} route={route} />
            <div className="p-4 border-t border-white/10 text-xs">
              <p className="font-bold text-white truncate">{me.full_name ?? me.email}</p>
              <p className="capitalize text-white/50">{me.role}</p>
              <div className="mt-3 flex gap-2">
                <a href="/" className="btn btn-sm bg-white/10 text-white hover:bg-white/15">View site</a>
                <button onClick={logout} className="btn btn-sm bg-white/10 text-white hover:bg-white/15">Log out</button>
              </div>
              <DesktopAlertsButton />
            </div>
          </aside>
          {navOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setNavOpen(false)} />}

          {/* main */}
          <div className="min-w-0">
            <header className="lg:hidden sticky top-0 z-20 h-14 bg-bg/95 backdrop-blur border-b border-line flex items-center gap-3 px-4">
              <button className="btn-outline btn-sm w-9 px-0" onClick={() => setNavOpen(true)} aria-label="Open menu">☰</button>
              <span className="font-bold">{route.label}</span>
            </header>
            <main className="p-4 sm:p-6 lg:p-10 max-w-[1280px]">{route.page?.({ me, sub })}</main>
          </div>
        </div>
      </ToastProvider>
    </QueryClientProvider>
  );
}

function SideNav({ visible, route }: { visible: Route[]; route: Route }) {
  const counts = useNavCounts();
  return (
    <nav className="flex-1 overflow-y-auto p-3 space-y-0.5" aria-label="Admin">
      {visible.map((r) => {
        const active = r === route;
        const n = counts.data?.[r.path] ?? 0;
        return r.soon ? (
          <span key={r.path} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/35 cursor-default" title={`Coming in ${r.soon}`}>
            {r.icon}<span className="flex-1">{r.label}</span><span className="text-[10px] uppercase tracking-wider">{r.soon}</span>
          </span>
        ) : (
          <a key={r.path} href={`#/${r.path}`} aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold ${active ? 'bg-brand text-night' : 'hover:bg-white/8 hover:text-white'}`}>
            {r.icon}<span className="flex-1">{r.label}</span>
            {n > 0 && <span className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] font-extrabold grid place-items-center ${active ? 'bg-night text-brand' : 'bg-[#f2a93b] text-night'}`} aria-label={`${n} waiting`}>{n}</span>}
          </a>
        );
      })}
    </nav>
  );
}
