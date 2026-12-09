import { createImage } from '@/editor/factory';
import { addElement } from '@/editor/actions';
import { MAX_IMAGE_BYTES } from '@/lib/constants';
import { formatBytes } from '@/lib/utils';
import { usePagesStore } from '@/stores/pages';
import { useUiStore } from '@/stores/ui';

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_DIM = 4096;

export interface NormalizedImage { src: string; mime: 'image/png' | 'image/jpeg'; width: number; height: number }

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the image.'));
    r.readAsDataURL(blob);
  });
}

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      return await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('This image could not be decoded. It may be corrupt.'));
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function normalizeImageFile(file: File): Promise<NormalizedImage> {
  const name = file.name.toLowerCase();
  const type = file.type || (name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : /\.jpe?g$/.test(name) ? 'image/jpeg' : '');
  if (!ACCEPTED.includes(type)) throw new Error('Unsupported image type. Please use PNG, JPG or WebP.');
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`This image is too large (${formatBytes(file.size)}). The limit is ${formatBytes(MAX_IMAGE_BYTES)}.`);
  if (file.size === 0) throw new Error('This image file is empty.');

  const bmp = await decode(file);
  const sw = bmp.width;
  const sh = bmp.height;
  if (!sw || !sh) throw new Error('This image has no size.');
  const k = Math.min(1, MAX_DIM / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k));
  const h = Math.max(1, Math.round(sh * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not process this image.');
  const mime: 'image/png' | 'image/jpeg' = type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(bmp, 0, 0, w, h);
  if ('close' in bmp) bmp.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, mime, 0.92));
  if (!blob) throw new Error('Could not encode the image.');
  return { src: await blobToDataUrl(blob), mime, width: w, height: h };
}

export async function insertImageFile(file: File, opts: { pageId?: string; at?: { x: number; y: number } } = {}): Promise<void> {
  const ui = useUiStore.getState();
  try {
    const img = await normalizeImageFile(file);
    const { pages, current } = usePagesStore.getState();
    const page = (opts.pageId ? pages.find((p) => p.id === opts.pageId) : undefined) ?? pages[current];
    if (!page) throw new Error('Open a document first.');
    // Fit inside half the page width and 80% of its height (tall, narrow images would otherwise overflow).
    const maxW = Math.min(page.width * 0.5, page.height * 0.8 * (img.width / img.height));
    const el = createImage(page.id, img.src, img.mime, img.width, img.height, 0, 0, maxW);
    el.x = opts.at ? opts.at.x - el.width / 2 : (page.width - el.width) / 2;
    el.y = opts.at ? opts.at.y - el.height / 2 : (page.height - el.height) / 2;
    el.x = Math.max(0, Math.min(el.x, page.width - el.width));
    el.y = Math.max(0, Math.min(el.y, page.height - el.height));
    addElement(el, { select: true, label: 'Insert image' });
  } catch (e) {
    ui.toast('error', e instanceof Error ? e.message : 'Could not insert the image.');
  }
}
