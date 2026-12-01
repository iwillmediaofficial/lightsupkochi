import { defineMiddleware } from 'astro:middleware';

/**
 * Edge cache for public, server-rendered catalog pages.
 * Uses Cloudflare's Cache API, so repeat visits are served from the nearest data centre
 * without touching Supabase or using Worker CPU. Pages set their own Cache-Control TTL.
 * (On *.workers.dev the Cache API is a no-op; caching starts once the custom domain is connected.)
 */
const CACHEABLE = [/^\/$/, /^\/rent(\/|$)/, /^\/product\//, /^\/kits(\/|$)/, /^\/catalog\.json$/];

export const onRequest = defineMiddleware(async (ctx, next) => {
  const { request, url } = ctx;
  if (
    ctx.isPrerendered ||
    import.meta.env.DEV ||
    request.method !== 'GET' ||
    typeof caches === 'undefined' ||
    !CACHEABLE.some((r) => r.test(url.pathname))
  ) {
    return next();
  }

  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(url.toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;

  const res = await next();
  if (res.status === 200 && res.headers.get('Cache-Control')?.includes('s-maxage')) {
    await cache.put(key, res.clone());
  }
  return res;
});
