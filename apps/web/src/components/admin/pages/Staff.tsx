import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError, type AppRole } from '../../../lib/supabase';
import { PageHeader, Loading, ErrorBox, Empty, useToast, fmtDateTime } from '../ui';

type Member = { id: string; full_name: string | null; email: string; phone: string | null; role: AppRole; is_active: boolean; created_at: string };
type Invite = { id: string; email: string; role: AppRole; created_at: string; expires_at: string };

const ROLE_HELP: Record<string, string> = {
  staff: 'Bookings, walk-ins, pickup & return, slips',
  manager: 'Staff + products, kits, stock, pricing, fee waivers',
  owner: 'Everything, including settings, staff and reports',
};

export default function Staff() {
  const qc = useQueryClient();
  const toast = useToast();
  const [lastInvite, setLastInvite] = useState<{ email: string; applied: boolean } | null>(null);

  const team = useQuery({
    queryKey: ['staff-team'],
    queryFn: async () => {
      const { data, error } = await supabase()
        .from('profiles')
        .select('id, full_name, email, phone, role, is_active, created_at')
        .neq('role', 'customer')
        .order('role', { ascending: false })
        .order('created_at');
      if (error) throw error;
      return data as Member[];
    },
  });

  const invites = useQuery({
    queryKey: ['staff-invites'],
    queryFn: async () => {
      const { data, error } = await supabase()
        .from('staff_invites')
        .select('id, email, role, created_at, expires_at')
        .is('accepted_at', null)
        .is('revoked_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as Invite[];
    },
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['staff-team'] });
    qc.invalidateQueries({ queryKey: ['staff-invites'] });
  };

  const invite = useMutation({
    mutationFn: async ({ email, role }: { email: string; role: AppRole }) => {
      const { data, error } = await supabase().rpc('invite_staff', { p_email: email, p_role: role });
      if (error) throw error;
      return { email, applied: !!(data as { applied: boolean }).applied };
    },
    onSuccess: (r) => {
      setLastInvite(r);
      toast(r.applied ? `${r.email} is now on the team` : `Invite created for ${r.email}`);
      refresh();
    },
    onError: (e) => toast(friendlyError(e), false),
  });

  const setRole = useMutation({
    mutationFn: async ({ id, role }: { id: string; role: AppRole }) => {
      const { error } = await supabase().rpc('set_user_role', { p_user: id, p_role: role });
      if (error) throw error;
    },
    onSuccess: () => { toast('Role updated'); refresh(); },
    onError: (e) => { toast(friendlyError(e), false); refresh(); },
  });

  const setActive = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase().rpc('set_user_active', { p_user: id, p_active: active });
      if (error) throw error;
    },
    onSuccess: (_d, v) => { toast(v.active ? 'Account re-activated' : 'Account deactivated'); refresh(); },
    onError: (e) => toast(friendlyError(e), false),
  });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase().rpc('revoke_staff_invite', { p_invite: id });
      if (error) throw error;
    },
    onSuccess: () => { toast('Invite revoked'); refresh(); },
    onError: (e) => toast(friendlyError(e), false),
  });

  function onInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    invite.mutate({ email: String(f.get('email')).trim(), role: f.get('role') as AppRole });
    e.currentTarget.reset();
  }

  const signupUrl = `${location.origin}/signup`;
  const waText = encodeURIComponent(
    `You're invited to the Lights Up Kochi staff panel. Create your account with this email (${lastInvite?.email ?? ''}) here: ${signupUrl}`,
  );

  return (
    <>
      <PageHeader title="Staff" sub="Invite team members and control what they can do." />

      <div className="grid gap-6 xl:grid-cols-[1fr_380px] items-start">
        <section className="card overflow-hidden">
          <div className="px-5 py-4 border-b border-line flex items-center justify-between">
            <h2 className="font-bold">Team</h2>
            <span className="text-xs text-dim">{team.data?.length ?? 0} members</span>
          </div>
          {team.isLoading ? <Loading /> : team.error ? <div className="p-5"><ErrorBox error={team.error} /></div> : (
            <ul className="divide-y divide-line">
              {team.data!.map((m) => (
                <li key={m.id} className="px-5 py-4 flex flex-wrap items-center gap-4">
                  <div className="size-10 rounded-full bg-soft grid place-items-center font-bold text-sm">
                    {(m.full_name ?? m.email).slice(0, 1).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-[180px]">
                    <p className="font-semibold">{m.full_name ?? '—'} {!m.is_active && <span className="badge-bad ml-1">Deactivated</span>}</p>
                    <p className="text-xs text-dim">{m.email}{m.phone ? ` · ${m.phone}` : ''}</p>
                  </div>
                  <select
                    className="input h-9 w-[130px] text-sm"
                    value={m.role}
                    aria-label={`Role for ${m.email}`}
                    onChange={(e) => setRole.mutate({ id: m.id, role: e.target.value as AppRole })}
                  >
                    <option value="staff">Staff</option>
                    <option value="manager">Manager</option>
                    <option value="owner">Owner</option>
                    <option value="customer">Remove access</option>
                  </select>
                  <button
                    className={m.is_active ? 'btn-outline btn-sm' : 'btn-dark btn-sm'}
                    onClick={() => {
                      if (m.is_active && !confirm(`Deactivate ${m.email}? They lose admin access immediately.`)) return;
                      setActive.mutate({ id: m.id, active: !m.is_active });
                    }}
                  >
                    {m.is_active ? 'Deactivate' : 'Re-activate'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="space-y-6">
          <form onSubmit={onInvite} className="card p-5 space-y-4">
            <h2 className="font-bold">Invite a team member</h2>
            <div>
              <label className="label" htmlFor="inv-email">Email</label>
              <input className="input" id="inv-email" name="email" type="email" required placeholder="name@example.com" />
            </div>
            <div>
              <label className="label" htmlFor="inv-role">Role</label>
              <select className="input" id="inv-role" name="role" defaultValue="staff">
                <option value="staff">Staff</option>
                <option value="manager">Manager</option>
                <option value="owner">Owner</option>
              </select>
            </div>
            <ul className="text-xs text-dim space-y-1">
              {Object.entries(ROLE_HELP).map(([k, v]) => <li key={k}><b className="capitalize text-ink">{k}:</b> {v}</li>)}
            </ul>
            <button className="btn-primary w-full" disabled={invite.isPending}>{invite.isPending ? 'Inviting…' : 'Send invite'}</button>

            {lastInvite && !lastInvite.applied && (
              <div className="rounded-xl bg-soft p-4 text-sm space-y-3">
                <p>Ask <b>{lastInvite.email}</b> to sign up with that exact email. They get staff access automatically.</p>
                <div className="flex gap-2 flex-wrap">
                  <button type="button" className="btn-outline btn-sm" onClick={() => { navigator.clipboard.writeText(signupUrl); toast('Link copied'); }}>Copy sign-up link</button>
                  <a className="btn-dark btn-sm" href={`https://wa.me/?text=${waText}`} target="_blank" rel="noopener">Share on WhatsApp</a>
                </div>
              </div>
            )}
          </form>

          <section className="card overflow-hidden">
            <h2 className="font-bold px-5 py-4 border-b border-line">Pending invites</h2>
            {invites.isLoading ? <Loading /> : !invites.data?.length ? (
              <p className="px-5 py-4 text-sm text-dim">No pending invites.</p>
            ) : (
              <ul className="divide-y divide-line">
                {invites.data.map((i) => (
                  <li key={i.id} className="px-5 py-3 flex items-center gap-3 text-sm">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate">{i.email}</p>
                      <p className="text-xs text-dim capitalize">{i.role} · expires {fmtDateTime(i.expires_at)}</p>
                    </div>
                    <button className="btn-ghost btn-sm" onClick={() => revoke.mutate(i.id)}>Revoke</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
      {team.data && team.data.length === 0 && <Empty>No staff yet.</Empty>}
    </>
  );
}
