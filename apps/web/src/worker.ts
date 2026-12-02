/**
 * Worker entry, in front of Astro.
 * 1. Sends every request on a non-canonical address (http://, the bare domain, the old workers.dev
 *    address) to https://www.lightsupkochi.com, keeping the path and query (the browser keeps the #fragment).
 * 2. Adds the site-wide security headers from public/_headers to pages rendered on request, which the
 *    static-file layer does not cover. Static files already get them; existing headers are never replaced.
 * Pages run through here first (see run_worker_first in wrangler.jsonc); hashed build files and images do not.
 */
import handler from '@astrojs/cloudflare/entrypoints/server';
import headersFile from '../public/_headers?raw';

const CANONICAL = 'www.lightsupkochi.com';

/** the header lines under the `/*` rule in public/_headers */
const SITE_HEADERS: [string, string][] = (() => {
  const out: [string, string][] = [];
  let inAll = false;
  for (const line of headersFile.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) { inAll = line.trim() === '/*'; continue; }
    const i = line.indexOf(':');
    if (inAll && i > 0) out.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
  }
  return out;
})();

export default {
  ...handler,
  async fetch(request: Request, env: never, ctx: never) {
    const url = new URL(request.url);
    if (url.protocol === 'http:' || url.hostname === 'lightsupkochi.com' || url.hostname.endsWith('.workers.dev')) {
      url.protocol = 'https:';
      url.hostname = CANONICAL;
      url.port = '';
      return Response.redirect(url.toString(), 301);
    }
    const res: Response = await handler.fetch(request, env, ctx);
    const missing = SITE_HEADERS.filter(([k]) => !res.headers.has(k));
    if (!missing.length) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of missing) out.headers.set(k, v);
    return out;
  },
};
