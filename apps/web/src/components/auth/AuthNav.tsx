import { useEffect, useState } from 'react';

/**
 * Header account button. Deliberately does NOT load supabase-js: it only reads the
 * saved session from localStorage, so public pages stay light and fast.
 */
type Saved = { signedIn: boolean; staff: boolean };

function readSaved(): Saved {
  try {
    const raw = localStorage.getItem('luk-auth');
    const signedIn = !!raw && !!JSON.parse(raw)?.access_token;
    const role = localStorage.getItem('luk-role');
    return { signedIn, staff: signedIn && !!role && role !== 'customer' };
  } catch {
    return { signedIn: false, staff: false };
  }
}

export default function AuthNav() {
  const [s, setS] = useState<Saved | null>(null);
  useEffect(() => {
    setS(readSaved());
    const onStorage = () => setS(readSaved());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  if (!s) return <span className="inline-block w-[92px]" aria-hidden />;
  if (!s.signedIn) {
    const next = encodeURIComponent(location.pathname + location.search);
    return (
      <a href={`/login?next=${next}`} className="btn-dark">
        Log in
      </a>
    );
  }
  return (
    <div className="flex gap-2">
      {s.staff && (
        <a href="/admin" className="btn-outline hidden sm:inline-flex">
          Admin
        </a>
      )}
      <a href="/account" className="btn-dark">
        Account
      </a>
    </div>
  );
}
