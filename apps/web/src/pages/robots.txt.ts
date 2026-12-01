import type { APIRoute } from 'astro';

// Built at deploy time from `site`, so the sitemap URL follows the domain automatically.
export const GET: APIRoute = ({ site }) =>
  new Response(
    [
      'User-agent: *',
      ...['/admin', '/account', '/login', '/signup', '/reset-password', '/book', '/slip'].map((p) => `Disallow: ${p}`),
      '',
      `Sitemap: ${new URL('/sitemap.xml', site)}`,
      '',
    ].join('\n'),
    { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
  );
