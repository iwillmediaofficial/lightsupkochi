// Fails the build if server-rendered pages reference /_astro/* files that were not emitted
// for the browser (seen once: a page linked a stylesheet name that did not exist → unstyled page).
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url)); // handles spaces in the path
const client = join(root, 'client');
const refs = new Set();

function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(mjs|js|html)$/.test(f)) {
      for (const m of readFileSync(p, 'utf8').matchAll(/\/_astro\/[A-Za-z0-9._-]+\.(?:css|js)/g)) refs.add(m[0]);
    }
  }
}
walk(join(root, 'server'));
walk(client);

const missing = [...refs].filter((r) => !existsSync(join(client, r)));
if (missing.length) {
  console.error(`\n✗ ${missing.length} referenced asset(s) missing from dist/client — do NOT deploy:\n  ${missing.join('\n  ')}\n`);
  process.exit(1);
}
console.log(`✓ assets check: ${refs.size} referenced /_astro files all present`);
