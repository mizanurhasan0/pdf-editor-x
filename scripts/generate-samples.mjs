// Generates the sample/test PDFs in public/samples. Run: npm run samples
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import 'regenerator-runtime/runtime.js'; // fontkit's Indic (Bengali) shaper needs it
import fontkit from '@pdf-lib/fontkit';
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public/samples');
mkdirSync(out, { recursive: true });
const font = (n) => readFileSync(join(root, 'public/fonts', n));
const save = async (doc, name) => { writeFileSync(join(out, name), await doc.save()); console.log('wrote', name); };

const lorem = 'PDF Studio edits text locally in your browser. Select a line, change the words, font, size or colour, then export a new PDF.';

// 1. Normal selectable text, multiple fonts + sizes ------------------------------------------
{
  const doc = await PDFDocument.create();
  const h = await doc.embedFont(StandardFonts.HelveticaBold);
  const hr = await doc.embedFont(StandardFonts.Helvetica);
  const ti = await doc.embedFont(StandardFonts.TimesRoman);
  const tb = await doc.embedFont(StandardFonts.TimesRomanBoldItalic);
  const co = await doc.embedFont(StandardFonts.Courier);
  const p = doc.addPage([595.28, 841.89]);
  p.drawText('Quarterly Report', { x: 50, y: 780, size: 30, font: h, color: rgb(0.1, 0.2, 0.5) });
  p.drawText('Prepared by the finance team — Q3 2026', { x: 50, y: 755, size: 12, font: hr, color: rgb(0.4, 0.4, 0.4) });
  p.drawText('Helvetica 11pt: ' + lorem, { x: 50, y: 720, size: 11, font: hr, maxWidth: 480, lineHeight: 15 });
  p.drawText('Times Roman 14pt: The quick brown fox jumps over the lazy dog.', { x: 50, y: 680, size: 14, font: ti });
  p.drawText('Times Bold Italic 16pt: Important notice', { x: 50, y: 650, size: 16, font: tb, color: rgb(0.7, 0.1, 0.1) });
  p.drawText('Courier 10pt: const total = items.reduce((a, b) => a + b, 0);', { x: 50, y: 620, size: 10, font: co });
  p.drawText('Small print 7pt: terms and conditions apply to all orders.', { x: 50, y: 595, size: 7, font: hr });
  p.drawText('Large display 40pt', { x: 50, y: 540, size: 40, font: h });
  // Table
  const rows = [['Item', 'Qty', 'Unit', 'Total'], ['Notebook', '4', '3.50', '14.00'], ['Pen set', '2', '8.25', '16.50'], ['Desk lamp', '1', '29.90', '29.90']];
  const xs = [50, 250, 330, 420];
  rows.forEach((r, i) => {
    const y = 480 - i * 24;
    r.forEach((c, j) => p.drawText(c, { x: xs[j], y, size: 11, font: i === 0 ? h : hr }));
    p.drawLine({ start: { x: 45, y: y - 6 }, end: { x: 520, y: y - 6 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
  });
  p.drawRectangle({ x: 50, y: 330, width: 200, height: 60, color: rgb(1, 0.95, 0.7) });
  p.drawText('Text on a coloured box', { x: 62, y: 355, size: 13, font: hr, color: rgb(0.2, 0.2, 0.2) });
  const p2 = doc.addPage([595.28, 841.89]);
  p2.drawText('Page two', { x: 50, y: 780, size: 24, font: h });
  p2.drawText('Second page body text for multi-page navigation tests.', { x: 50, y: 750, size: 12, font: hr });
  await save(doc, 'sample-text.pdf');
}

// 2. Images + shapes ---------------------------------------------------------------------------
{
  const c = createCanvas(400, 240);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 400, 240);
  grad.addColorStop(0, '#2563eb'); grad.addColorStop(1, '#db2777');
  g.fillStyle = grad; g.fillRect(0, 0, 400, 240);
  g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(200, 120, 70, 0, Math.PI * 2); g.fill();
  const png = c.toBuffer('image/png');
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595.28, 841.89]);
  const img = await doc.embedPng(png);
  p.drawImage(img, { x: 50, y: 560, width: 300, height: 180 });
  p.drawText('Figure 1 — gradient test image', { x: 50, y: 540, size: 11, font: f });
  p.drawEllipse({ x: 450, y: 650, xScale: 60, yScale: 40, color: rgb(0.2, 0.7, 0.4) });
  p.drawText('Text sits next to graphics and images.', { x: 50, y: 500, size: 14, font: f });
  await save(doc, 'sample-images.pdf');
}

// 3. Multi-page (12 pages) -----------------------------------------------------------------------
{
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= 12; i++) {
    const p = doc.addPage([612, 792]);
    p.drawText(`Chapter ${i}`, { x: 60, y: 700, size: 32, font: b });
    p.drawText(`This is page ${i} of 12. ${lorem}`, { x: 60, y: 660, size: 12, font: f, maxWidth: 480, lineHeight: 16 });
  }
  await save(doc, 'sample-multipage.pdf');
}

// 4. Bangla + English ----------------------------------------------------------------------------
{
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const bn = await doc.embedFont(font('noto-sans-bengali-400-normal.woff'));
  const bnb = await doc.embedFont(font('noto-sans-bengali-700-normal.woff'));
  const ro = await doc.embedFont(font('roboto-400-normal.woff'));
  const p = doc.addPage([595.28, 841.89]);
  p.drawText('Bangla and English', { x: 50, y: 780, size: 26, font: ro });
  p.drawText('বাংলা ও ইংরেজি পাঠ্য', { x: 50, y: 740, size: 22, font: bnb });
  p.drawText('আমার সোনার বাংলা, আমি তোমায় ভালোবাসি।', { x: 50, y: 700, size: 16, font: bn });
  p.drawText('Mixed line: Dhaka (ঢাকা) is the capital of Bangladesh.', { x: 50, y: 660, size: 14, font: ro });
  await save(doc, 'sample-bangla-english.pdf');
}

// 5. Scanned (image-only) page -------------------------------------------------------------------------
{
  const W = 1240, H = 1754; // A4 @150dpi
  const c = createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#1a1a1a';
  g.font = 'bold 64px sans-serif'; g.fillText('INVOICE 2026-0042', 120, 220);
  g.font = '38px sans-serif';
  const lines = ['Customer: Acme Trading Ltd', 'Date: 9 December 2026', 'Description: Consulting services', 'Amount due: 1,250.00 EUR', 'Payment within 14 days, thank you.'];
  lines.forEach((l, i) => g.fillText(l, 120, 360 + i * 80));
  const img = c.toBuffer('image/jpeg', 85);
  const doc = await PDFDocument.create();
  const p = doc.addPage([595.28, 841.89]);
  const j = await doc.embedJpg(img);
  p.drawImage(j, { x: 0, y: 0, width: 595.28, height: 841.89 });
  await save(doc, 'sample-scanned.pdf');
}

// 6. Rotated page (/Rotate 90) + cropbox -----------------------------------------------------------------
{
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([600, 400]);
  p.drawText('This page has /Rotate 90', { x: 60, y: 300, size: 24, font: f });
  p.drawText('Overlay coordinates must follow the rotation.', { x: 60, y: 260, size: 14, font: f });
  p.setRotation(degrees(90));
  await save(doc, 'sample-rotated.pdf');
}
