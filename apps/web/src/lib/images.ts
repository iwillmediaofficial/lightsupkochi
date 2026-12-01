/**
 * Browser-side image processing: photos are resized and converted to WebP BEFORE upload,
 * so storage stays small and no paid image transformations are needed.
 */

export const SIZES = [400, 800, 1600] as const;

async function decode(file: Blob): Promise<ImageBitmap> {
  // imageOrientation respects phone EXIF rotation
  return createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
}

export async function toWebp(bitmap: ImageBitmap, maxWidth: number, quality = 0.82): Promise<Blob> {
  const scale = Math.min(1, maxWidth / bitmap.width);
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', quality));
  if (!blob || blob.type !== 'image/webp') throw new Error('This browser cannot create WebP images. Please use Chrome, Edge or Firefox.');
  return blob;
}

/** Product photo → { 400, 800, 1600 } WebP blobs + original dimensions. */
export async function productVariants(file: File) {
  if (!file.type.startsWith('image/')) throw new Error(`${file.name} is not an image`);
  const bmp = await decode(file);
  const out: Record<number, Blob> = {};
  for (const s of SIZES) out[s] = await toWebp(bmp, s);
  const dims = { width: bmp.width, height: bmp.height };
  bmp.close();
  return { blobs: out, ...dims };
}

/** ID photo → one compressed image (max 1800 px) for the private bucket. */
export async function compressId(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose a photo (JPG, PNG or WebP).');
  const bmp = await decode(file);
  const blob = await toWebp(bmp, 1800, 0.85);
  bmp.close();
  return blob;
}

export const randomId = (n = 12) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

export const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\+/g, ' plus ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
