import { CONFIG } from './config';

export type Img = { key: string | null; url: string | null; alt?: string | null } | null;

export interface CatalogCategory { id: string; name: string; slug: string; icon: string | null; description: string | null; img?: Img }
export interface CatalogProduct {
  id: string; slug: string; name: string; category: string | null; brand: string | null; summary: string | null;
  day: number; hour: number; deposit: number; min_hours: number; tags: string[]; featured: boolean; img: Img; units: number;
}
export interface CatalogKit { id: string; slug: string; name: string; summary: string | null; day: number; hour: number; deposit: number; img: Img; items: number }
export interface Snapshot { generated_at: string; categories: CatalogCategory[]; products: CatalogProduct[]; kits: CatalogKit[] }

export interface ProductDetail {
  id: string; slug: string; name: string; brand: string | null; summary: string | null; description: string | null;
  specs: Record<string, string>; tags: string[]; day: number; hour: number; deposit: number; min_hours: number;
  category: { name: string; slug: string } | null; images: NonNullable<Img>[]; units: number;
  related: { slug: string; name: string; day: number; img: Img }[]; kits: { slug: string; name: string }[];
}
export interface KitDetail {
  id: string; slug: string; name: string; summary: string | null; description: string | null;
  day: number; hour: number; deposit: number; min_hours: number; img: Img; value: number;
  items: { qty: number; slug: string; name: string; published: boolean; day: number; img: Img }[];
}

/** Server-side call to a public catalog function (publishable key; RLS + definer functions). */
export async function publicRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: CONFIG.supabaseKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Catalog error ${res.status}`);
  return (await res.json()) as T;
}

export const getSnapshot = () => publicRpc<Snapshot>('catalog_snapshot');
export const getProduct = (slug: string) => publicRpc<ProductDetail | null>('get_product', { p_slug: slug });
export const getKit = (slug: string) => publicRpc<KitDetail | null>('get_kit', { p_slug: slug });

/** Edge + browser caching for public catalog pages (admin edits show within ~5 minutes). */
export function cachePublic(headers: Headers, seconds = 300) {
  headers.set('Cache-Control', `public, max-age=60, s-maxage=${seconds}, stale-while-revalidate=600`);
}

/** Image URL for a given width. Uploaded images have 400/800/1600 WebP versions in R2. */
export function imageUrl(img: Img, width: 400 | 800 | 1600 = 800): string | null {
  if (!img) return null;
  if (img.key) return `${CONFIG.mediaUrl}/${img.key}-${width}.webp`;
  if (img.url) return img.url.includes('images.unsplash.com') ? img.url.replace(/([?&])w=\d+/, `$1w=${width}`) : img.url;
  return null;
}
export function imageSrcSet(img: Img): string | undefined {
  if (!img) return undefined;
  if (!img.key && !img.url?.includes('images.unsplash.com')) return undefined;
  return ([400, 800, 1600] as const).map((w) => `${imageUrl(img, w)} ${w}w`).join(', ');
}

export const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
