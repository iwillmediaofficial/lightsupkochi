# Launch checklist — Lights Up Kochi

Work top to bottom. Items marked **(Claude)** are code/config changes to ask for once you have the details.

## 1. Domain (needed for email and edge caching)
- [x] `lightsupkochi.com` added to Cloudflare; nameservers switched at GoDaddy (2 Dec 2026).
- [x] **(Claude)** connected it:
  - `www.lightsupkochi.com` → the `lightsupkochi` worker (main address)
  - `lightsupkochi.com`, `http://` and the old workers.dev address → 301 to `https://www.lightsupkochi.com` (src/worker.ts)
  - `api.lightsupkochi.com` → the `lightsupkochi-api` worker (old workers.dev API address still answers)
  - updated `site`, API URL, allowed origins (CORS), the security policy (CSP) and the `site_url` setting
- [x] `media.lightsupkochi.com` → the `lightsupkochi-media` R2 bucket; site and API load photos from it.
- [ ] R2 → lightsupkochi-media → Settings → **Public Development URL → Disable** (the old r2.dev address).
- Edge caching of catalog pages now works (it only runs on the real domain).

## 2. Email (Resend)
- [ ] Resend → Domains → add your domain → add the DNS records it shows (in Cloudflare DNS) → Verify.
- [ ] Admin → Settings → Email: set **Sender** to `Lights Up Kochi <bookings@lightsupkochi.com>`, **Shop notification email**, then **turn Test mode off**.
- [ ] Send a test email, and make one real test booking to your own email.

## 3. Supabase Auth
- [ ] Authentication → URL Configuration: **Site URL** = `https://www.lightsupkochi.com`; Redirect URLs: `https://www.lightsupkochi.com/**`.
- [ ] Authentication → Sign In / Providers → Email: **turn "Confirm email" ON**.
- [ ] Authentication → Emails → SMTP: use Resend (host `smtp.resend.com`, port 465, user `resend`, password = a Resend API key, sender `bookings@lightsupkochi.com`), so sign-up/reset emails come from your domain without Supabase's 2-per-hour limit.
- [ ] Optional: Google login (Providers → Google) — **(Claude)** adds the button.

## 4. Bot protection (Turnstile) — in this order
- [ ] Cloudflare → Turnstile → Add widget → domains: `lightsupkochi.com` (covers www), mode **Managed**.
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
