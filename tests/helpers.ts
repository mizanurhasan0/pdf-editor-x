import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PageModel } from '@/types/editor';
import type { FontLoader } from '@/engine/export/fonts';
import { buildBlocks, type FontDetails, type RawTextItem } from '@/engine/text/group';

export const root = join(__dirname, '..');
export const sample = (name: string): Uint8Array => new Uint8Array(readFileSync(join(root, 'public/samples', name)));

/** Loads bundled fonts straight from public/ (the browser fetches them over HTTP). */
export const fsFontLoader: FontLoader = async (url) => {
  const b = readFileSync(join(root, 'public', url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

export async function loadPdfJs() {
  return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as typeof import('pdfjs-dist');
}

export async function openWithPdfJs(bytes: Uint8Array) {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, standardFontDataUrl: join(root, 'node_modules/pdfjs-dist/standard_fonts/') }).promise;
  return doc;
}

/** Describe each page of `bytes` like the app does (width/height/view/rotation). */
export async function pageModels(bytes: Uint8Array): Promise<PageModel[]> {
  const doc = await openWithPdfJs(bytes);
  const out: PageModel[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    out.push({
      id: `pg${i}`,
      source: { type: 'pdf', index: i },
      width: vp.width,
      height: vp.height,
      rotation: 0,
      intrinsicRotation: (((page.rotate % 360) + 360) % 360) as 0 | 90 | 180 | 270,
      view: page.view as [number, number, number, number],
    });
  }
  return out;
}

export async function extractBlocks(bytes: Uint8Array, pageIndex: number) {
  const doc = await openWithPdfJs(bytes);
  const page = await doc.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = tc.items.filter((i) => 'str' in i) as unknown as RawTextItem[];
  const fonts: Record<string, FontDetails> = {};
  return buildBlocks(items, vp.transform, fonts, `p${pageIndex}`);
}

export async function pageText(bytes: Uint8Array, pageIndex: number): Promise<string> {
  const doc = await openWithPdfJs(bytes);
  const page = await doc.getPage(pageIndex + 1);
  const tc = await page.getTextContent();
  return tc.items.map((i) => ('str' in i ? i.str : '')).join(' ');
}

/** Render a page to RGBA pixels using pdf.js + @napi-rs/canvas. */
export async function renderPixels(bytes: Uint8Array, pageIndex: number, scale = 1) {
  const doc = await openWithPdfJs(bytes);
  const page = await doc.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale });
  const { createCanvas } = await import('@napi-rs/canvas');
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data: img.data, pixel: (x: number, y: number) => {
    const i = (Math.round(y) * canvas.width + Math.round(x)) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]] as [number, number, number];
  } };
}
