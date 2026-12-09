// Copies third-party runtime assets from node_modules into /public so that
// PDF.js, fonts and Tesseract OCR all load from the local origin (no CDN, no network).
import { cpSync, existsSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const pub = join(root, 'public');
const ensure = (d) => mkdirSync(d, { recursive: true });
const copy = (from, to) => {
  if (!existsSync(from)) { console.warn('[copy-assets] missing', from); return; }
  ensure(dirname(to));
  cpSync(from, to, { recursive: true });
};

// PDF.js worker, CMaps (CJK etc.) and standard fonts (for non-embedded base-14 fonts)
copy(join(nm, 'pdfjs-dist/build/pdf.worker.min.mjs'), join(pub, 'pdf.worker.min.mjs'));
copy(join(nm, 'pdfjs-dist/cmaps'), join(pub, 'pdfjs/cmaps'));
copy(join(nm, 'pdfjs-dist/standard_fonts'), join(pub, 'pdfjs/standard_fonts'));

// Fonts used by the exporter (OFL licensed, via @fontsource)
const fonts = [
  ['roboto', 'roboto', 'latin'], ['open-sans', 'open-sans', 'latin'],
  ['lato', 'lato', 'latin'], ['montserrat', 'montserrat', 'latin'],
  ['noto-sans-bengali', 'noto-sans-bengali', 'bengali'],
  // Metric-compatible stand-ins for Georgia and Verdana (embedded on export)
  ['gelasio', 'gelasio', 'latin'], ['dejavu-sans', 'dejavu-sans', 'latin'],
];
for (const [pkg, id, subset] of fonts) {
  for (const w of ['400', '700']) for (const s of ['normal', 'italic']) {
    const file = join(nm, '@fontsource', pkg, 'files', `${pkg}-${subset}-${w}-${s}.woff`);
    if (existsSync(file)) { ensure(join(pub, 'fonts')); copyFileSync(file, join(pub, 'fonts', `${id}-${w}-${s}.woff`)); }
  }
}

// Tesseract.js: worker, wasm core and English language data
const tess = join(nm, 'tesseract.js/dist/worker.min.js');
copy(tess, join(pub, 'tesseract/worker.min.js'));
const coreDir = join(nm, 'tesseract.js-core');
if (existsSync(coreDir)) {
  ensure(join(pub, 'tesseract/core'));
  for (const f of readdirSync(coreDir)) if (f.startsWith('tesseract-core') && f.endsWith('.js') ) copyFileSync(join(coreDir, f), join(pub, 'tesseract/core', f));
  for (const f of readdirSync(coreDir)) if (f.endsWith('.wasm')) copyFileSync(join(coreDir, f), join(pub, 'tesseract/core', f));
}
const lang = join(nm, '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
copy(lang, join(pub, 'tesseract/lang/eng.traineddata.gz'));
console.log('[copy-assets] done');
