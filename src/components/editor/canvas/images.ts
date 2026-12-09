import { useEffect, useState } from 'react';

interface Entry { img: HTMLImageElement; refs: number; ready: boolean; subs: Set<() => void> }
const cache = new Map<string, Entry>();

function acquire(src: string): Entry {
  let e = cache.get(src);
  if (!e) {
    const img = new Image();
    e = { img, refs: 0, ready: false, subs: new Set() };
    const entry = e;
    img.onload = () => { entry.ready = true; entry.subs.forEach((f) => f()); };
    img.src = src;
    if (img.complete && img.naturalWidth) entry.ready = true;
    cache.set(src, e);
  }
  e.refs++;
  return e;
}

function release(src: string): void {
  const e = cache.get(src);
  if (!e) return;
  if (--e.refs <= 0) {
    cache.delete(src);
    e.img.onload = null;
    e.img.src = '';
  }
}

/** Cached HTMLImageElement for a data URL (ref-counted; released when no node uses it). */
export function useCachedImage(src: string): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    const e = acquire(src);
    const update = () => setImg(e.ready ? e.img : null);
    e.subs.add(update);
    update();
    return () => { e.subs.delete(update); release(src); };
  }, [src]);
  return img;
}
