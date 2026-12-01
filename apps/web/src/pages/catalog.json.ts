import type { APIRoute } from 'astro';
import { getSnapshot, cachePublic } from '../lib/catalog';

export const prerender = false;

/** Whole public catalog as JSON (used by booking UI and anything that needs fast search). */
export const GET: APIRoute = async () => {
  const snapshot = await getSnapshot();
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  cachePublic(headers);
  return new Response(JSON.stringify(snapshot), { headers });
};
