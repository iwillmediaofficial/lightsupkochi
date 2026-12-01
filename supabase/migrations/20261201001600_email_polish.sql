-- Lights Up Kochi — 0016: email polish: PNG logo (Outlook can't show WebP); walk-in confirmation wording.

create or replace function private.email_layout(p_title text, p_body text, p_cta_label text default null, p_cta_url text default null)
returns text language sql stable security definer set search_path = '' as $$
  select format($html$<!doctype html><html><body style="margin:0;background:#f6f7f2;font-family:Arial,Helvetica,sans-serif;color:#141a15">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#f6f7f2;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e3e7dd">
<tr><td style="background:#101511;padding:18px 24px"><img src="%s/brand/logo-email.png" alt="Lights Up Kochi" width="180" height="58" style="display:block;width:180px;height:auto;border:0"></td></tr>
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
  elsif p_kind = 'approved' and b.source = 'walk_in' then
    v_subject := format('Your booking %s · Lights Up Kochi', b.ref);
    v_body := private.p(format('Hi %s, thanks for renting with us! Here are your booking details.', v_first))
           || private.booking_block(p_booking)
           || private.p('Please return the gear by the time above. Need more time? Call or WhatsApp us before the return time.');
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
