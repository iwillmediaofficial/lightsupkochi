-- Lights Up Kochi — 0005: default settings (editable later in Admin → Settings)

insert into public.settings (key, value, is_public, description) values
  ('shop', jsonb_build_object(
      'name', 'Lights Up Kochi',
      'address', 'RAPR 11, Panakkattampilly Road, Anjumuri, Vyttila P.O, Kochi, Kerala 682019',
      'phone', '+91 80869 20412',
      'whatsapp', '918086920412',
      'hours', 'Open 24 hours',
      'map_url', 'https://maps.google.com/?q=Lights+Up+Kochi+Vyttila'),
    true, 'Shop details shown on the site and rental slips'),
  ('min_booking_hours', '4', true, 'Minimum rental length in hours (products can override)'),
  ('default_hourly_divisor', '10', true, 'If a product has no hourly rate: hourly = day rate ÷ this'),
  ('cap_extra_hours_at_day_rate', 'true', true, 'Leftover hours never cost more than one day'),
  ('hour_rounding_minutes', '0', true, 'Minutes into a new hour before it is charged (0 = every started hour)'),
  ('buffer_minutes', '60', false, 'Gap kept free between rentals of the same unit'),
  ('extension_cutoff_minutes', '120', true, 'Customers must request an extension this long before the due time'),
  ('late_grace_minutes', '0', true, 'Grace period before late charges start'),
  ('late_penalty_fixed', '0', true, 'Fixed late penalty added to the hourly late charge'),
  ('max_pending_bookings', '3', false, 'Pending bookings allowed per customer'),
  ('staff_can_approve', 'true', false, 'Whether the Staff role can approve bookings and extensions'),
  ('email_test_mode', 'true', false, 'Send every email to the test inbox instead of customers'),
  ('email_daily_limit', '95', false, 'Stop sending emails after this many per day (Resend free = 100)'),
  ('id_retention_months', '24', false, 'Delete ID documents of accounts inactive this long'),
  ('slip_terms', to_jsonb('Equipment must be returned in the same condition. Late returns are charged hourly. Damages and losses are deducted from the deposit or charged at repair/replacement cost.'::text),
    true, 'Short terms printed on the rental slip');
