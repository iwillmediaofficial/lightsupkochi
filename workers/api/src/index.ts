import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';

/**
 * Lights Up Kochi API worker.
 * Only does what the browser cannot safely do itself:
 *   - write ID documents to the PRIVATE R2 bucket and stream them to staff
 *   - write product images to the public media bucket (managers)
 *   - scheduled jobs (keep-alive now; reminders and emails in later phases)
 * It never holds a Supabase service key: every database call runs with the
 * caller's own token, so row-level security and role checks still apply.
 */

type Bindings = {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  ALLOWED_ORIGINS: string;
  MEDIA_PUBLIC_URL: string;
  MEDIA: R2Bucket;
  KYC: R2Bucket;
};
type Role = 'customer' | 'staff' | 'manager' | 'owner';
type Me = { id: string; role: Role; is_active: boolean };
type Env = { Bindings: Bindings; Variables: { me: Me; token: string } };

const RANK: Record<Role, number> = { customer: 0, staff: 1, manager: 2, owner: 3 };
const MAX_ID_BYTES = 5 * 1024 * 1024;
const MAX_MEDIA_BYTES = 3 * 1024 * 1024;

const app = new Hono<Env>();

app.use('*', async (c, next) => {
  const allowed = c.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim());
  return cors({
    origin: (o) => (allowed.includes(o) ? o : null),
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    maxAge: 86400,
  })(c, next);
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong' }, 500);
});

app.get('/health', (c) => c.json({ ok: true }));

/* ---------------------------------------------------------------- auth */

/** Call a Postgres function through PostgREST as the signed-in user (RLS applies). */
async function rpc<T>(c: Context<Env>, fn: string, args: Record<string, unknown> = {}): Promise<{ data: T | null; error: boolean }> {
  const res = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: c.env.SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${c.get('token')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) return { data: null, error: true };
  return { data: (await res.json()) as T, error: false };
}

const requireRole = (min: Role) =>
  async (c: Context<Env>, next: () => Promise<void>) => {
    const token = c.req.header('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return c.json({ error: 'Not signed in' }, 401);
    c.set('token', token);
    // PostgREST validates the JWT; me() returns the caller's live role.
    const { data, error } = await rpc<Me[]>(c, 'me');
    const me = data?.[0];
    if (error || !me) return c.json({ error: 'Session expired. Please log in again.' }, 401);
    if (!me.is_active || RANK[me.role] < RANK[min]) return c.json({ error: 'Not allowed' }, 403);
    c.set('me', me);
    await next();
  };

/* ------------------------------------------------------------- helpers */

/** Identify images by their first bytes, not by the (spoofable) Content-Type. */
function sniffImage(b: Uint8Array): 'jpg' | 'png' | 'webp' | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

async function readBody(c: Context<Env>, max: number): Promise<Uint8Array | Response> {
  const len = Number(c.req.header('Content-Length') ?? 0);
  if (len > max) return c.json({ error: `File too large (max ${Math.round(max / 1048576)} MB)` }, 413);
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (buf.byteLength === 0) return c.json({ error: 'Empty file' }, 400);
  if (buf.byteLength > max) return c.json({ error: `File too large (max ${Math.round(max / 1048576)} MB)` }, 413);
  return buf;
}

/* ------------------------------------------------- ID documents (private) */

// Customer uploads one side of their ID. Returns the key to pass to submit_id_document().
app.post('/kyc/upload', requireRole('customer'), async (c) => {
  const side = c.req.query('side');
  if (side !== 'front' && side !== 'back') return c.json({ error: 'side must be front or back' }, 400);
  const body = await readBody(c, MAX_ID_BYTES);
  if (body instanceof Response) return body;
  const ext = sniffImage(body);
  if (!ext) return c.json({ error: 'Upload a JPG, PNG or WebP photo' }, 415);

  const me = c.get('me');
  const key = `kyc/${me.id}/${crypto.randomUUID()}-${side}.${ext}`;
  await c.env.KYC.put(key, body, {
    httpMetadata: { contentType: MIME[ext] },
    customMetadata: { uploadedBy: me.id, side },
  });
  return c.json({ key });
});

// Staff photograph a walk-in customer's ID at the counter. Key goes to staff_submit_id().
app.post('/kyc/upload-for', requireRole('staff'), async (c) => {
  const side = c.req.query('side');
  const customer = c.req.query('customer') ?? '';
  if (side !== 'front' && side !== 'back') return c.json({ error: 'side must be front or back' }, 400);
  if (!/^[0-9a-f-]{36}$/.test(customer)) return c.json({ error: 'Bad customer id' }, 400);
  const body = await readBody(c, MAX_ID_BYTES);
  if (body instanceof Response) return body;
  const ext = sniffImage(body);
  if (!ext) return c.json({ error: 'Upload a JPG, PNG or WebP photo' }, 415);

  const me = c.get('me');
  const key = `kyc/${customer}/${crypto.randomUUID()}-${side}.${ext}`;
  await c.env.KYC.put(key, body, {
    httpMetadata: { contentType: MIME[ext] },
    customMetadata: { uploadedBy: me.id, side, capturedByStaff: 'true' },
  });
  return c.json({ key });
});

// Staff view an ID document. The database logs every view in the audit log.
app.get('/kyc/file', requireRole('staff'), async (c) => {
  const key = c.req.query('key') ?? '';
  if (!/^kyc\/[0-9a-f-]{36}\/[0-9a-f-]{36}-(front|back)\.(jpg|png|webp)$/.test(key)) return c.json({ error: 'Bad key' }, 400);
  const { data: ok, error } = await rpc<boolean>(c, 'authorize_id_view', { p_key: key });
  if (error || ok !== true) return c.json({ error: 'Not allowed' }, 403);
  const obj = await c.env.KYC.get(key);
  if (!obj) return c.json({ error: 'Not found' }, 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  });
});

// Owner deletes an ID file (retention clean-up or a customer's "delete my data" request).
// Owner-only; the admin then removes the database record with purge_id_documents().
app.delete('/kyc/file', requireRole('owner'), async (c) => {
  const key = c.req.query('key') ?? '';
  if (!/^kyc\/[0-9a-f-]{36}\/[0-9A-Za-z-]{4,40}-(front|back)\.(jpg|png|webp)$/.test(key)) return c.json({ error: 'Bad key' }, 400);
  await c.env.KYC.delete(key);
  return c.json({ ok: true });
});

/* ---------------------------------------------- product media (public) */

// Managers upload pre-resized WebP images (the browser makes 400/800/1600 px versions).
app.post('/media/upload', requireRole('manager'), async (c) => {
  const base = c.req.query('base') ?? '';
  const size = c.req.query('size') ?? '';
  if (!/^(products|kits|categories)\/[a-z0-9-]{1,80}\/[a-z0-9-]{8,40}$/.test(base)) return c.json({ error: 'Bad base key' }, 400);
  if (!['400', '800', '1600'].includes(size)) return c.json({ error: 'size must be 400, 800 or 1600' }, 400);
  const body = await readBody(c, MAX_MEDIA_BYTES);
  if (body instanceof Response) return body;
  if (sniffImage(body) !== 'webp') return c.json({ error: 'Images must be WebP' }, 415);

  const key = `${base}-${size}.webp`;
  await c.env.MEDIA.put(key, body, {
    httpMetadata: { contentType: 'image/webp', cacheControl: 'public, max-age=31536000, immutable' },
  });
  return c.json({ key, url: c.env.MEDIA_PUBLIC_URL ? `${c.env.MEDIA_PUBLIC_URL}/${key}` : null });
});

app.delete('/media', requireRole('manager'), async (c) => {
  const base = c.req.query('base') ?? '';
  if (!/^(products|kits|categories)\/[a-z0-9-]{1,80}\/[a-z0-9-]{8,40}$/.test(base)) return c.json({ error: 'Bad base key' }, 400);
  await c.env.MEDIA.delete(['400', '800', '1600'].map((s) => `${base}-${s}.webp`));
  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));

/* ------------------------------------------------------------- cron */

async function keepAlive(env: Bindings) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/settings?select=key&limit=1`, {
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY },
  });
  console.log('keep-alive', res.status);
}

export default {
  fetch: app.fetch,
  scheduled: async (_e: ScheduledController, env: Bindings, ctx: ExecutionContext) => {
    ctx.waitUntil(keepAlive(env));
  },
} satisfies ExportedHandler<Bindings>;
