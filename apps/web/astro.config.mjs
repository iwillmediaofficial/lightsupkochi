// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// Pages are static by default (served free from Cloudflare's edge).
// Catalog pages opt in to on-demand rendering + edge caching in Phase 2.
export default defineConfig({
  site: process.env.SITE_URL || 'https://lightsupkochi.iwillmediaofficial.workers.dev',
  // Images are pre-sized to WebP on upload, so no paid image transformations are needed.
  adapter: cloudflare({ imageService: 'passthrough' }),
  integrations: [react()],
  vite: { plugins: [tailwindcss()] },
  build: { inlineStylesheets: 'auto' },
  prefetch: { prefetchAll: false, defaultStrategy: 'hover' },
});
