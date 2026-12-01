# Lights Up Kochi

Rental management web app for Lights Up Kochi — camera, lens, lighting, cinema and audio equipment rental, Vyttila, Kochi.

- `apps/web` — public site, customer account and admin panel (Astro + React + Tailwind, Cloudflare Workers)
- `workers/api` — API worker for private ID documents, product images and scheduled jobs (Hono, R2)
- `supabase/migrations` — database schema, row-level security and functions (apply in order)
- `brand/` — logo source · `apps/web/public/brand` — generated logo variants
- `docs/PLAN.md` — full project plan and phase status

## Local development

```bash
cd apps/web && npm install && npx astro dev        # http://localhost:4321
cd workers/api && npm install && npx wrangler dev  # http://localhost:8787
```

Public config lives in `apps/web/.env.development` / `.env.production` (Supabase URL and publishable key only).
Never commit service keys or API secrets; use `wrangler secret put` for those.

## Deploy

```bash
npx wrangler login
npx wrangler r2 bucket create lightsupkochi-media
npx wrangler r2 bucket create lightsupkochi-kyc
cd workers/api && npx wrangler deploy
cd apps/web && npm run build && npx wrangler deploy
```
