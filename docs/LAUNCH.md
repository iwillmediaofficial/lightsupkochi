# Launch checklist — Lights Up Kochi

Work top to bottom. Items marked **(Claude)** are code/config changes to ask for once you have the details.

## 1. Domain (needed for email and edge caching)
- [ ] Add the domain to Cloudflare (Websites → Add site) and switch the nameservers at your registrar.
- [ ] Tell Claude the domain. **(Claude)** connects it:
  - `yourdomain` and `www` → the `lightsupkochi` worker
  - `api.yourdomain` → the `lightsupkochi-api` worker
  - `media.yourdomain` → the `lightsupkochi-media` R2 bucket (then the r2.dev test URL is switched off)
  - updates `site`, API/media URLs, allowed origins (CORS), the security policy (CSP) and the `site_url` setting.
- Edge caching of catalog pages starts working automatically on the real domain.

## 2. Email (Resend)
- [ ] Resend → Domains → add your domain → add the DNS records it shows (in Cloudflare DNS) → Verify.
- [ ] Admin → Settings → Email: set **Sender** to `Lights Up Kochi <bookings@yourdomain>`, **Shop notification email**, then **turn Test mode off**.
- [ ] Send a test email, and make one real test booking to your own email.

## 3. Supabase Auth
- [ ] Authentication → URL Configuration: **Site URL** = `https://yourdomain`; Redirect URLs: `https://yourdomain/**`.
- [ ] Authentication → Sign In / Providers → Email: **turn "Confirm email" ON**.
- [ ] Authentication → Emails → SMTP: use Resend (host `smtp.resend.com`, port 465, user `resend`, password = a Resend API key, sender `bookings@yourdomain`), so sign-up/reset emails come from your domain without Supabase's 2-per-hour limit.
- [ ] Optional: Google login (Providers → Google) — **(Claude)** adds the button.

## 4. Bot protection (Turnstile) — in this order
- [ ] Cloudflare → Turnstile → Add widget → domains: your domain (+ the workers.dev test domain), mode **Managed**.
- [ ] Send Claude the **site key** (public). **(Claude)** sets `PUBLIC_TURNSTILE_SITE_KEY` and deploys — the check appears on login/sign-up.
- [ ] Only after that: Supabase → Authentication → Attack Protection → **Enable CAPTCHA**, provider Turnstile, paste the **secret key**.
  (Doing this before the site key is deployed would block every login.)

## 5. Backups
- [ ] Add GitHub secrets `SUPABASE_DB_URL` and `BACKUP_PASSPHRASE` (see `docs/BACKUP.md`), run the workflow once, check the artifact appears.
- [ ] Store the passphrase in your password manager.

## 6. Security housekeeping
- [ ] Make the GitHub repository **private** (Settings → General → Danger Zone). No secrets are in it, but the code and migrations don't need to be public.
- [ ] Supabase → Authentication → enable **leaked password protection** if your plan allows it.
- [ ] Every staff account: strong unique password. Remove anyone who left (Admin → Staff → Deactivate).

## 7. Real data
- [ ] Admin → Products → filter **"Sample prices (to review)"** → set real prices (the tag disappears when you change the price).
- [ ] Hide or delete sample products you don't rent; upload real photos (replaces the stock images).
- [ ] Import the full product list by CSV (Products → Import CSV → Download template).
- [ ] Set unit counts and serial numbers; print asset-tag labels.
- [ ] Settings: minimum hours, buffer, late penalty, extension cut-off, slip terms, shop details.
- [ ] Pricing rules / coupons you want at launch.
- [ ] Invite staff (Admin → Staff).
- [ ] Remove test bookings if any were made (ask Claude — it also resets the booking number so real bookings start at LUK-2026-00001).

## 8. Final smoke test (on the real domain, phone + laptop)
- [ ] Browse → product → Add to booking → sign up (new email) → details → ID upload → book.
- [ ] Admin gets the alert + email → verify ID & approve → customer gets the confirmation email.
- [ ] Hand over → slip prints → request extension as customer → approve → return with a late fee → return slip.
- [ ] Walk-in booking at the counter with an ID photo.
- [ ] Reports show the test money; then delete the test bookings.
