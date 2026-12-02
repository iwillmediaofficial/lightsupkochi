import type { APIRoute } from 'astro';
import { getSnapshot } from '../lib/catalog';

export const prerender = false;

/** All public pages for search engines; catalog pages come from the live catalog. */
export const GET: APIRoute = async ({ site }) => {
  const snap = await getSnapshot();
  const day = new Date().toISOString().slice(0, 10);
  const url = (path: string, priority: string) =>
    `<url><loc>${new URL(path, site).href}</loc><lastmod>${day}</lastmod><priority>${priority}</priority></url>`;
  const body = [
    url('/', '1.0'), url('/rent', '0.9'), url('/kits', '0.8'),
    url('/how-it-works', '0.5'), url('/contact', '0.6'), url('/terms', '0.3'), url('/privacy', '0.3'),
    ...snap.categories.map((c) => url(`/rent/${c.slug}`, '0.8')),
    ...snap.products.map((p) => url(`/product/${p.slug}`, '0.7')),
    ...snap.kits.map((k) => url(`/kits/${k.slug}`, '0.7')),
  ].join('');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600, s-maxage=3600' },
  });
};
