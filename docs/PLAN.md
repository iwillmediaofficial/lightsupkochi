# Lights Up Kochi — Rental Management Web App: Project Plan

Single web app to run every rental operation for Lights Up Kochi (camera, lens, lighting, cinema and audio rental, Vyttila, Kochi). Customers browse without logging in, book after login, and upload one ID once. Staff approve bookings, run walk-ins, pickups, returns, extensions and slips. No online payments.

## Decisions

| Topic | Decision |
|---|---|
| Pricing | Hourly. Each full 24 h = day rate; leftover hours × hourly rate, capped at one day rate. Any length above a minimum. |
| Shop hours | Open 24 hours; any pickup/return time |
| Grace period | None (setting, default 0) |
| Late return | Charged hourly with the same rule (+ optional fixed penalty) |
| Deposit | Optional per product/kit, recorded offline |
| Collection | Shop only |
| Kits | Yes — available only if every component is free |
| Serial tracking | Yes — units with asset tags; allocated per booking; no double booking (DB exclusion constraint) |
| Rental slip | PDF made in the browser: pickup, extension (versioned), return |
| Extensions | Per item, admin must confirm (approve / partly approve / reject) |
| Discounts | Admin "Pricing rules": duration tiers, scopes, date windows, customer discounts, coupons, manual adjustment with reason |
| Staff | Owner invites by email; roles Owner / Manager / Staff; deactivate instantly |
| Payments | None online; optional offline payment record |
| Testing hosting | `*.workers.dev`, email + password login (no confirmation), Resend test sender |
| Launch | Own domain, Resend domain verified, email confirmation on, Google login |

## Architecture

| Layer | Choice |
|---|---|
| Web (`apps/web`) | Astro 7 + React islands + Tailwind 4, deployed as a Cloudflare Worker with static assets. Static pages cost nothing; catalog pages will be server-rendered and edge-cached (Phase 2). |
| Admin | React SPA at `/admin` (one static file, hash routes), TanStack Query |
| Database & auth | Supabase Postgres + Auth + RLS (`supabase/migrations`) |
| API (`workers/api`) | Hono worker: private ID uploads/views (R2 `lightsupkochi-kyc`), product images (R2 `lightsupkochi-media`), cron jobs. Uses the caller's token, never a service key. |
| Email | Resend (Phase 5), test mode until the domain is verified |

### Security model
- RLS on every table. Roles live in `profiles.role`, read through `private.*` SECURITY DEFINER helpers.
- Customers can update only their contact columns (column-level grants). Role/ID status/blacklist changes go through RPCs that check the caller's role.
- ID documents: private R2 bucket; the worker streams them only to staff after `authorize_id_view()` logs the view.
- Audit log trigger on catalog, pricing, settings, staff, bookings, charges, deposits.
- CSP + security headers in `apps/web/public/_headers`.

### Free-plan safeguards
- Daily cron keeps Supabase from pausing.
- Static pages + edge cache; one cached catalog JSON for search (Phase 2).
- Images converted to WebP 400/800/1600 in the browser before upload (no paid transformations).
- Email daily limit setting (95) under Resend's 100/day.
- API worker bundle kept small (~70 KB) for low CPU.

## Phases

1. **Foundation** ✅ — repo, brand assets and design system, full database schema with RLS, email/password login, roles, staff invites, settings, audit log, API worker skeleton.
2. **Catalog** ✅ — products, units (asset tags), kits, categories, CSV import/export, browser WebP image pipeline, public catalog with instant search, product/kit pages with price examples, edge caching; 50 sample products loaded (tag `sample-price` = placeholder price).
3. **Pricing & booking** ✅ — hourly pricing engine (`quote_price`), discount rules (best + stackable) and coupons, unit availability with buffer and maintenance, browser cart, `/book` checkout (details → one-time private ID upload → terms → book), My bookings with cancel, admin pricing/coupons and bookings list.
4. **Operations** ✅ — approve (with ID verification) / reject / cancel / no-show with automatic unit allocation; walk-in & phone bookings (walk-in customers without login, merged on sign-up by email; ID captured at the counter); hand-over with unit swaps, deposit and payment; partial/full returns with hourly late fee, damage, deposit deduction/refund, waivers (manager); printable A4 rental slips with QR (pickup/return, versioned); customers with ID review, notes, blacklist and discount; availability timeline; dashboard agenda.
5. **Extensions & notifications** ✅ — per-item extension requests with price/availability preview, staff approve/partly approve/change times/reject and direct extend, extension slips; Resend email from the database (pg_cron + pg_net, key in Vault, test mode, daily limit, dedupe) for bookings, reminders, overdue, ID review, extensions, staff invites, admin alerts and a daily summary; live admin alerts (Realtime chime, toast, desktop notification) with sidebar badges; email log and test button in Settings.
6. **Launch prep** ✅ — owner reports (money, bookings, customers, top gear, utilisation, daily chart, CSV), sitemap + robots, Turnstile-ready auth forms (Supabase CAPTCHA), weekly encrypted GitHub Actions backups (`docs/BACKUP.md`), ID retention purge + per-customer ID deletion, security review of every function, contrast and tap-target fixes, post-build asset check (Lighthouse mobile on live pages: performance 94–97, accessibility 100, best practices 100, SEO 100). Remaining: domain and go-live — see `docs/LAUNCH.md`.

## Launch checklist
1. Connect the domain → web worker, `api.` → API worker, `media.` → R2 media bucket.
2. Verify the domain in Resend (SPF, DKIM, DMARC); set `email_test_mode` to false.
3. Supabase Auth: turn on email confirmation, set the Site URL, add Google login, use Resend as SMTP.
4. Update `ALLOWED_ORIGINS`, `MEDIA_PUBLIC_URL`, `SITE_URL` and the CSP.
5. Clear test data, import real products.
6. Final Lighthouse and security check.
