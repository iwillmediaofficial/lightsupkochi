-- Lights Up Kochi — 0015: email notifications via Resend, sent from the database
--
-- Events (booking created/approved/…, extensions, ID review, staff invites) queue rows in email_log.
-- pg_cron runs every minute: pg_net posts queued emails to Resend and records the result.
-- The Resend API key lives ONLY in Supabase Vault (name: resend_api_key), added by the owner.
-- email_test_mode = true sends everything to email_test_inbox with the real recipient in the subject.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

alter table public.email_log
  add column if not exists to_name text,
  add column if not exists subject text,
  add column if not exists html text,
  add column if not exists dedupe_key text unique,
  add column if not exists request_id bigint,
  add column if not exists sent_to text,
  add column if not exists sent_at timestamptz;
create index if not exists email_log_queue_idx on public.email_log (created_at) where status in ('queued', 'sending');

insert into public.settings (key, value, is_public, description) values
  ('email_from', to_jsonb('Lights Up Kochi <onboarding@resend.dev>'::text), false, 'Sender. Use your own domain once it is verified in Resend'),
  ('email_test_inbox', to_jsonb(coalesce((select email::text from public.profiles where role = 'owner' order by created_at limit 1), '')), false,
     'While test mode is on, every email goes here (must be your Resend account email)'),
  ('notify_email', to_jsonb(coalesce((select email::text from public.profiles where role = 'owner' order by created_at limit 1), '')), false,
     'Shop inbox for new bookings, extension requests and the daily summary'),
  ('site_url', to_jsonb('https://lightsupkochi.iwillmediaofficial.workers.dev'::text), true, 'Website address used in email links')
on conflict (key) do nothing;

-------------------------------------------------------------------------------
-- helpers
-------------------------------------------------------------------------------
create or replace function private.setting_text(p_key text, p_default text default '')
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select value #>> '{}' from public.settings where key = p_key), p_default)
$$;

create or replace function private.h(p text)
returns text language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$$;

create or replace function private.ist(p timestamptz)
returns text language sql stable set search_path = '' as $$
  select to_char(p at time zone 'Asia/Kolkata', 'Dy, DD Mon, HH12:MI AM')
$$;

create or replace function private.rs(p numeric)
returns text language sql immutable set search_path = '' as $$
  select '₹' || trim(to_char(round(coalesce(p, 0)), 'FM99,99,99,990'))
$$;

-- branded, email-client-safe layout (tables + inline styles)
create or replace function private.email_layout(p_title text, p_body text, p_cta_label text default null, p_cta_url text default null)
returns text language sql stable security definer set search_path = '' as $$
  select format($html$<!doctype html><html><body style="margin:0;background:#f6f7f2;font-family:Arial,Helvetica,sans-serif;color:#141a15">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#f6f7f2;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e3e7dd">
<tr><td style="background:#101511;padding:18px 24px"><img src="%s/brand/logo-light-480.webp" alt="Lights Up Kochi" height="36" style="display:block;height:36px"></td></tr>
<tr><td style="padding:28px 24px 8px"><h1 style="margin:0 0 12px;font-size:22px;line-height:1.25">%s</h1>%s</td></tr>
%s
<tr><td style="padding:20px 24px 26px;border-top:1px solid #e3e7dd;font-size:12px;color:#5f6a60;line-height:1.6">
%s<br>%s · %s<br><a href="https://wa.me/%s" style="color:#2b7a00">WhatsApp us</a></td></tr>
</table></td></tr></table></body></html>$html$,
    private.setting_text('site_url'), private.h(p_title), p_body,
    case when p_cta_url is not null then format('<tr><td style="padding:8px 24px 24px"><a href="%s" style="display:inline-block;background:#58f808;color:#101511;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:10px">%s</a></td></tr>', p_cta_url, private.h(p_cta_label)) else '' end,
    private.h((select value ->> 'name' from public.settings where key = 'shop')),
    private.h((select value ->> 'address' from public.settings where key = 'shop')),
    private.h((select value ->> 'phone' from public.settings where key = 'shop')),
    (select value ->> 'whatsapp' from public.settings where key = 'shop'))
$$;

create or replace function private.p(p_text text)
returns text language sql immutable set search_path = '' as $$
  select '<p style="margin:0 0 12px;font-size:15px;line-height:1.55">' || p_text || '</p>'
$$;

-- items + times + money block for a booking
create or replace function private.booking_block(p_booking uuid, p_show_total boolean default true)
returns text language sql stable security definer set search_path = '' as $$
  select format('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;border:1px solid #e3e7dd;border-radius:12px;font-size:14px">
<tr><td style="padding:12px 14px;border-bottom:1px solid #e3e7dd"><b>%s</b><br><span style="color:#5f6a60">Pickup %s<br>Return by %s</span></td></tr>
<tr><td style="padding:12px 14px">%s</td></tr>%s</table>',
    private.h(b.ref), private.ist(b.pickup_at), private.ist(b.return_at),
    (select string_agg(format('%s%s%s', private.h(coalesce(k.name, p.name)), case when i.qty > 1 then ' ×' || i.qty else '' end,
              case when i.due_at <> b.return_at then ' <span style="color:#5f6a60">(due ' || private.ist(i.due_at) || ')</span>' else '' end), '<br>' order by i.created_at)
       from public.booking_items i left join public.products p on p.id = i.product_id left join public.kits k on k.id = i.kit_id
      where i.booking_id = b.id and i.parent_item_id is null and i.status <> 'cancelled'),
    case when p_show_total then format('<tr><td style="padding:12px 14px;border-top:1px solid #e3e7dd">Total <b>%s</b>%s · pay at the shop</td></tr>',
      private.rs(b.total), case when b.deposit_total > 0 then ' · refundable deposit ' || private.rs(b.deposit_total) else '' end) else '' end)
  from public.bookings b where b.id = p_booking
$$;

create or replace function private.queue_email(
  p_to text, p_name text, p_template text, p_booking uuid, p_subject text, p_html text, p_dedupe text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(trim(p_to), '') = '' or p_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
  insert into public.email_log (to_email, to_name, template, booking_id, subject, html, dedupe_key, status)
  values (lower(trim(p_to)), p_name, p_template, p_booking, p_subject, p_html, p_dedupe, 'queued')
  on conflict (dedupe_key) do nothing;
end $$;

-------------------------------------------------------------------------------
-- booking emails
-------------------------------------------------------------------------------
create or replace function private.booking_email(p_booking uuid, p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings; c public.profiles; v_site text := private.setting_text('site_url');
  v_shop jsonb := (select value from public.settings where key = 'shop');
  v_first text; v_subject text; v_body text; v_cta text; v_url text;
begin
  select * into b from public.bookings where id = p_booking;
  select * into c from public.profiles where id = b.customer_id;
  v_first := private.h(coalesce(split_part(c.full_name, ' ', 1), 'there'));
  v_url := v_site || '/account#bookings';
  v_cta := 'View my booking';

  if p_kind = 'received' then
    v_subject := format('Booking received · %s', b.ref);
    v_body := private.p(format('Hi %s, thanks for booking with us! We have received your booking and will confirm it shortly.', v_first))
           || private.booking_block(p_booking)
           || private.p(case when c.id_status = 'pending' then 'We will check your ID before confirming.' else 'You will get another email once it is confirmed.' end);
  elsif p_kind = 'approved' then
    v_subject := format('Confirmed: %s · pickup %s', b.ref, private.ist(b.pickup_at));
    v_body := private.p(format('Hi %s, your booking is <b>confirmed</b>. See you at the shop!', v_first))
           || private.booking_block(p_booking)
           || private.p(format('📍 %s<br><a href="%s" style="color:#2b7a00">Open in Google Maps</a> · Open 24 hours', private.h(v_shop ->> 'address'), v_shop ->> 'map_url'))
           || private.p('Please bring the original ID you uploaded. Need more time later? Request an extension from your account.');
  elsif p_kind = 'rejected' then
    v_subject := format('Booking not approved · %s', b.ref);
    v_body := private.p(format('Hi %s, sorry, we could not approve booking %s.', v_first, private.h(b.ref)))
           || private.p('<b>Reason:</b> ' || private.h(b.decision_reason))
           || private.p('Call or WhatsApp us and we will help you find an alternative.');
    v_cta := 'Browse other gear'; v_url := v_site || '/rent';
  elsif p_kind = 'cancelled' then
    v_subject := format('Booking cancelled · %s', b.ref);
    v_body := private.p(format('Hi %s, booking %s has been cancelled.', v_first, private.h(b.ref)))
           || case when b.decision_reason is not null then private.p('<b>Note from the shop:</b> ' || private.h(b.decision_reason)) else '' end;
  elsif p_kind = 'pickup_reminder' then
    v_subject := format('Reminder: pickup %s · %s', private.ist(b.pickup_at), b.ref);
    v_body := private.p(format('Hi %s, a reminder that your gear is ready for pickup.', v_first)) || private.booking_block(p_booking)
           || private.p(format('📍 %s · <a href="%s" style="color:#2b7a00">Map</a>', private.h(v_shop ->> 'address'), v_shop ->> 'map_url'));
  elsif p_kind = 'return_reminder' then
    v_subject := format('Return due %s · %s', private.ist(b.return_at), b.ref);
    v_body := private.p(format('Hi %s, your rental is due back soon.', v_first)) || private.booking_block(p_booking, false)
           || private.p('Need more time? Request an extension from your account before the return time. Late returns are charged hourly.');
    v_cta := 'Request more time';
  elsif p_kind = 'overdue' then
    v_subject := format('Overdue: please return %s', b.ref);
    v_body := private.p(format('Hi %s, the gear from booking %s was due back and has not been returned yet.', v_first, private.h(b.ref)))
           || private.booking_block(p_booking, false)
           || private.p('Late time is charged hourly at the item rates. Please return it as soon as possible or call us.');
  else
    return;
  end if;

  perform private.queue_email(c.email::text, c.full_name, 'booking_' || p_kind, p_booking, v_subject,
    private.email_layout(v_subject, v_body, v_cta, v_url),
    case when p_kind in ('received', 'approved', 'rejected', 'cancelled', 'pickup_reminder') then p_kind || ':' || p_booking end);
end $$;

create or replace function private.admin_email(p_kind text, p_booking uuid, p_extra jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings; c public.profiles; v_subject text; v_body text; v_to text := private.setting_text('notify_email');
  v_link text;
begin
  select * into b from public.bookings where id = p_booking;
  select * into c from public.profiles where id = b.customer_id;
  v_link := private.setting_text('site_url') || '/admin#/bookings/' || p_booking;
  if p_kind = 'new_booking' then
    v_subject := format('New booking %s · %s · %s', b.ref, coalesce(c.full_name, 'customer'), private.rs(b.total));
    v_body := private.p(format('<b>%s</b> · %s%s', private.h(c.full_name), private.h(c.phone),
                case when c.id_status <> 'verified' then ' · <span style="color:#b26b00">ID ' || c.id_status || '</span>' else '' end))
           || private.booking_block(p_booking)
           || case when b.customer_note is not null then private.p('Note: ' || private.h(b.customer_note)) else '' end;
  elsif p_kind = 'extension_request' then
    v_subject := format('Extension request · %s · %s', b.ref, coalesce(c.full_name, ''));
    v_body := private.p(format('<b>%s</b> asks for more time (extra %s).', private.h(c.full_name), private.rs((p_extra ->> 'extra')::numeric)))
           || private.p(coalesce((select string_agg(format('%s: %s → <b>%s</b>', private.h(coalesce(k.name, p.name)), private.ist(ei.current_due_at), private.ist(ei.requested_due_at)), '<br>')
                 from public.extension_items ei join public.booking_items i on i.id = ei.booking_item_id
                 left join public.products p on p.id = i.product_id left join public.kits k on k.id = i.kit_id
                where ei.request_id = (p_extra ->> 'request')::uuid), ''));
  else
    return;
  end if;
  perform private.queue_email(v_to, 'Lights Up Kochi', 'admin_' || p_kind, p_booking, v_subject,
    private.email_layout(v_subject, v_body, 'Open in admin', v_link), 'admin_' || p_kind || ':' || coalesce(p_extra ->> 'request', p_booking::text));
end $$;

-------------------------------------------------------------------------------
-- triggers
-------------------------------------------------------------------------------
create or replace function private.on_booking_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.source = 'online' then
      perform private.booking_email(new.id, 'received');
      perform private.admin_email('new_booking', new.id);
    end if;
  elsif new.status is distinct from old.status then
    if new.status = 'approved' then perform private.booking_email(new.id, 'approved');
    elsif new.status = 'rejected' then perform private.booking_email(new.id, 'rejected');
    elsif new.status in ('cancelled', 'no_show') and new.decided_by is not null and new.decided_by <> new.customer_id then
      perform private.booking_email(new.id, 'cancelled');
    end if;
  end if;
  return new;
end $$;
-- deferred: runs at commit, after the booking's items are saved
create constraint trigger email_on_booking after insert or update of status on public.bookings
  deferrable initially deferred for each row execute function private.on_booking_change();

create or replace function private.on_extension_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare b public.bookings; c public.profiles; v_subject text; v_body text;
begin
  select * into b from public.bookings where id = new.booking_id;
  if tg_op = 'INSERT' then
    if new.requested_by = b.customer_id then
      perform private.admin_email('extension_request', new.booking_id, jsonb_build_object('request', new.id, 'extra', new.extra_amount));
    end if;
    return new;
  end if;
  if new.status is not distinct from old.status or new.status not in ('approved', 'partially_approved', 'rejected') then return new; end if;
  select * into c from public.profiles where id = b.customer_id;
  if new.status = 'rejected' then
    v_subject := format('Extension not approved · %s', b.ref);
    v_body := private.p(format('Hi %s, sorry, we could not extend booking %s.', private.h(split_part(c.full_name, ' ', 1)), private.h(b.ref)))
           || private.p('<b>Reason:</b> ' || private.h(new.decision_reason))
           || private.p('Please return the gear by the original time, or call us.');
  else
    v_subject := format('Extension confirmed · %s', b.ref);
    v_body := private.p(format('Hi %s, your extension is confirmed%s.', private.h(split_part(c.full_name, ' ', 1)),
                case when new.status = 'partially_approved' then ' (partly, see the times below)' else '' end))
           || private.p(coalesce((select string_agg(format('%s: return by <b>%s</b>', private.h(coalesce(k.name, p.name)), private.ist(ei.approved_due_at)), '<br>')
                 from public.extension_items ei join public.booking_items i on i.id = ei.booking_item_id
                 left join public.products p on p.id = i.product_id left join public.kits k on k.id = i.kit_id
                where ei.request_id = new.id and ei.approved_due_at is not null), ''))
           || private.p(format('Extra rent: <b>%s</b>, payable at return.', private.rs(new.extra_amount)));
  end if;
  perform private.queue_email(c.email::text, c.full_name, 'extension_' || new.status, b.id, v_subject,
    private.email_layout(v_subject, v_body, 'View my booking', private.setting_text('site_url') || '/account#bookings'), 'extension:' || new.id);
  return new;
end $$;
create constraint trigger email_on_extension after insert or update of status on public.extension_requests
  deferrable initially deferred for each row execute function private.on_extension_change();

create or replace function private.on_id_review()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.profiles; v_subject text; v_body text;
begin
  if old.status <> 'pending' or new.status not in ('verified', 'rejected') then return new; end if;
  select * into c from public.profiles where id = new.user_id;
  if new.status = 'verified' then
    v_subject := 'Your ID is verified';
    v_body := private.p(format('Hi %s, your ID is verified. From now on you can book in one step.', private.h(split_part(c.full_name, ' ', 1))));
  else
    v_subject := 'Please upload your ID again';
    v_body := private.p(format('Hi %s, we could not verify the ID you uploaded.', private.h(split_part(c.full_name, ' ', 1))))
           || private.p('<b>Reason:</b> ' || private.h(new.reject_reason)) || private.p('Please upload a clear photo of the front and back from your account.');
  end if;
  perform private.queue_email(c.email::text, c.full_name, 'id_' || new.status, null, v_subject,
    private.email_layout(v_subject, v_body, 'Open my account', private.setting_text('site_url') || '/account'), 'id:' || new.id);
  return new;
end $$;
create trigger email_on_id_review after update of status on public.id_documents
  for each row execute function private.on_id_review();

create or replace function private.on_staff_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_subject text := 'You are invited to the Lights Up Kochi team';
begin
  if new.accepted_at is not null then return new; end if;
  perform private.queue_email(new.email::text, null, 'staff_invite', null, v_subject,
    private.email_layout(v_subject,
      private.p(format('You have been invited to join the Lights Up Kochi admin panel as <b>%s</b>.', new.role))
      || private.p(format('Create your account with <b>this email address</b> (%s). Your access is applied automatically. The invite expires on %s.', private.h(new.email::text), private.ist(new.expires_at))),
      'Create my account', private.setting_text('site_url') || '/signup'), 'invite:' || new.id);
  return new;
end $$;
create trigger email_on_staff_invite after insert on public.staff_invites
  for each row execute function private.on_staff_invite();

-------------------------------------------------------------------------------
-- reminders (every 10 minutes) and daily summary (20:00 IST)
-------------------------------------------------------------------------------
create or replace function private.queue_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  -- pickup reminder: confirmed bookings starting within 24 h (once)
  for r in select id from public.bookings where status = 'approved' and pickup_at between now() + interval '1 hour' and now() + interval '24 hours' loop
    perform private.booking_email(r.id, 'pickup_reminder');
  end loop;
  -- return reminder: due within 3 h (once per due time)
  for r in select b.id, min(i.due_at) as due from public.bookings b join public.booking_items i on i.booking_id = b.id
            where b.status = 'active' and i.status = 'out' and i.parent_item_id is null
            group by b.id having min(i.due_at) between now() and now() + interval '3 hours' loop
    if not exists (select 1 from public.email_log where dedupe_key = 'return:' || r.id || ':' || r.due) then
      perform private.booking_email(r.id, 'return_reminder');
      update public.email_log set dedupe_key = 'return:' || r.id || ':' || r.due
       where id = (select max(id) from public.email_log where booking_id = r.id and template = 'booking_return_reminder' and dedupe_key is null);
    end if;
  end loop;
  -- overdue: once per day while something is 30+ minutes late
  for r in select distinct b.id from public.bookings b join public.booking_items i on i.booking_id = b.id
            where b.status = 'active' and i.status = 'out' and i.due_at < now() - interval '30 minutes' loop
    if not exists (select 1 from public.email_log where dedupe_key = 'overdue:' || r.id || ':' || (now() at time zone 'Asia/Kolkata')::date) then
      perform private.booking_email(r.id, 'overdue');
      update public.email_log set dedupe_key = 'overdue:' || r.id || ':' || (now() at time zone 'Asia/Kolkata')::date
       where id = (select max(id) from public.email_log where booking_id = r.id and template = 'booking_overdue' and dedupe_key is null);
    end if;
  end loop;
end $$;

create or replace function private.queue_daily_summary()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_tomorrow date := (now() at time zone 'Asia/Kolkata')::date + 1;
  v_from timestamptz := v_tomorrow::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (v_tomorrow + 1)::timestamp at time zone 'Asia/Kolkata';
  v_pick text; v_ret text; v_pending int; v_overdue int; v_subject text;
begin
  select string_agg(format('%s · %s · %s', to_char(b.pickup_at at time zone 'Asia/Kolkata', 'HH12:MI AM'), private.h(b.ref), private.h(c.full_name)), '<br>' order by b.pickup_at)
    into v_pick from public.bookings b join public.profiles c on c.id = b.customer_id where b.status = 'approved' and b.pickup_at >= v_from and b.pickup_at < v_to;
  select string_agg(format('%s · %s · %s', to_char(x.due at time zone 'Asia/Kolkata', 'HH12:MI AM'), private.h(x.ref), private.h(x.name)), '<br>' order by x.due)
    into v_ret from (select b.ref, c.full_name as name, min(i.due_at) as due from public.bookings b join public.profiles c on c.id = b.customer_id
                      join public.booking_items i on i.booking_id = b.id
                     where b.status = 'active' and i.status = 'out' and i.due_at >= v_from and i.due_at < v_to group by b.ref, c.full_name) x;
  select count(*) into v_pending from public.bookings where status = 'pending';
  select count(distinct booking_id) into v_overdue from public.booking_items where status = 'out' and due_at < now();
  v_subject := format('Tomorrow: %s pickups, %s returns', coalesce(array_length(string_to_array(v_pick, '<br>'), 1), 0), coalesce(array_length(string_to_array(v_ret, '<br>'), 1), 0));
  perform private.queue_email(private.setting_text('notify_email'), 'Lights Up Kochi', 'admin_daily_summary', null, v_subject,
    private.email_layout('Plan for ' || to_char(v_tomorrow, 'Dy, DD Mon'),
      private.p('<b>Pickups</b><br>' || coalesce(v_pick, 'None'))
      || private.p('<b>Returns due</b><br>' || coalesce(v_ret, 'None'))
      || private.p(format('Waiting for approval: <b>%s</b> · Overdue now: <b>%s</b>', v_pending, v_overdue)),
      'Open dashboard', private.setting_text('site_url') || '/admin'),
    'summary:' || v_tomorrow);
end $$;

-------------------------------------------------------------------------------
-- sender (every minute)
-------------------------------------------------------------------------------
create or replace function private.reconcile_outbox()
returns void language sql security definer set search_path = '' as $$
  update public.email_log e set
    status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end,
    provider_id = case when r.status_code between 200 and 299 then (r.content::jsonb ->> 'id') end,
    error = case when r.status_code between 200 and 299 then null else left(coalesce(r.error_msg, r.content, 'timed out'), 500) end,
    sent_at = now()
  from net._http_response r
  where r.id = e.request_id and e.status = 'sending';
$$;

create or replace function private.send_outbox()
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_key text; v_test boolean; v_inbox text; v_from text; v_limit int; v_today int; e record; v_to text; v_subject text; v_req bigint; v_n int := 0;
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if v_key is null then return 0; end if;   -- not configured yet: keep emails queued
  v_test := coalesce((select (value #>> '{}')::boolean from public.settings where key = 'email_test_mode'), true);
  v_inbox := private.setting_text('email_test_inbox');
  v_from := private.setting_text('email_from', 'Lights Up Kochi <onboarding@resend.dev>');
  v_limit := private.setting_num('email_daily_limit', 95)::int;
  select count(*) into v_today from public.email_log
   where status in ('sent', 'sending') and sent_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');

  for e in select * from public.email_log where status = 'queued' order by created_at limit 10 for update skip locked loop
    if e.created_at < now() - interval '2 days' then
      update public.email_log set status = 'expired' where id = e.id;
      continue;
    end if;
    if v_today >= v_limit then
      update public.email_log set status = 'skipped_quota' where id = e.id;
      continue;
    end if;
    v_to := case when v_test then v_inbox else e.to_email end;
    v_subject := case when v_test then '[TEST → ' || e.to_email || '] ' || e.subject else e.subject end;
    if coalesce(v_to, '') = '' then continue; end if;
    v_req := net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object('from', v_from, 'to', jsonb_build_array(v_to), 'subject', v_subject, 'html', e.html),
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 10000);
    update public.email_log set status = 'sending', request_id = v_req, sent_to = v_to, sent_at = now() where id = e.id;
    v_today := v_today + 1;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Owner: send one test email now (to the test inbox)
create or replace function public.send_test_email()
returns text language plpgsql security definer set search_path = '' as $$
declare v_to text := private.setting_text('email_test_inbox');
begin
  if not private.is_owner() then raise exception 'Owner only' using errcode = '42501'; end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key') then
    raise exception 'NO_KEY: The Resend API key is not in Supabase Vault yet';
  end if;
  perform private.queue_email(v_to, null, 'test', null, 'Test email from Lights Up Kochi',
    private.email_layout('Emails are working 🎉', private.p('This is a test from your rental system. Booking confirmations, reminders and alerts will look like this.'),
      'Open admin', private.setting_text('site_url') || '/admin'));
  perform private.send_outbox();
  return v_to;
end $$;

revoke all on function private.setting_text(text, text), private.email_layout(text, text, text, text), private.booking_block(uuid, boolean),
  private.queue_email(text, text, text, uuid, text, text, text), private.booking_email(uuid, text), private.admin_email(text, uuid, jsonb),
  private.queue_reminders(), private.queue_daily_summary(), private.reconcile_outbox(), private.send_outbox(),
  private.on_booking_change(), private.on_extension_change(), private.on_id_review(), private.on_staff_invite() from public, anon, authenticated;
revoke all on function public.send_test_email() from public, anon;
grant execute on function public.send_test_email() to authenticated;

-------------------------------------------------------------------------------
-- schedules (UTC). 14:30 UTC = 20:00 IST
-------------------------------------------------------------------------------
select cron.schedule('luk-email-send', '* * * * *', 'select private.reconcile_outbox(); select private.send_outbox();');
select cron.schedule('luk-reminders', '*/10 * * * *', 'select private.queue_reminders();');
select cron.schedule('luk-daily-summary', '30 14 * * *', 'select private.queue_daily_summary();');
select cron.schedule('luk-net-cleanup', '0 3 * * *', $$delete from net._http_response where created < now() - interval '7 days'$$);

-------------------------------------------------------------------------------
-- live admin alerts (Supabase Realtime; RLS still applies)
-------------------------------------------------------------------------------
alter publication supabase_realtime add table public.bookings, public.extension_requests;
