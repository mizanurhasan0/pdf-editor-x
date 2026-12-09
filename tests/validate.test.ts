import { describe, expect, it } from 'vitest';
import { validatePdfFile } from '@/editor/validate';
import { MAX_FILE_BYTES } from '@/lib/constants';

const enc = (s: string) => new TextEncoder().encode(s);
const pdfHead = enc('%PDF-1.7\n%âãÏÓ\n1 0 obj');
const good = { name: 'doc.pdf', type: 'application/pdf', size: 1234 };

describe('validatePdfFile', () => {
  it('accepts a normal PDF', () => {
    expect(validatePdfFile(good, pdfHead)).toEqual({ ok: true });
  });

  it('accepts uppercase extensions and the legacy mime type', () => {
    expect(validatePdfFile({ ...good, name: 'SCAN.PDF' }, pdfHead).ok).toBe(true);
    expect(validatePdfFile({ name: 'noext', type: 'application/x-pdf', size: 10 }, pdfHead).ok).toBe(true);
  });

  it('accepts a file whose browser mime type is empty if it ends in .pdf', () => {
    expect(validatePdfFile({ ...good, type: '' }, pdfHead).ok).toBe(true);
  });

  it('accepts junk before the header (within the first 1024 bytes)', () => {
    const head = new Uint8Array([...new Uint8Array(100).fill(0x20), ...pdfHead]);
    expect(validatePdfFile(good, head).ok).toBe(true);
  });

  it('rejects empty files', () => {
    const r = validatePdfFile({ ...good, size: 0 }, new Uint8Array());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/empty/i);
  });

  it('rejects other file types', () => {
    const r = validatePdfFile({ name: 'photo.png', type: 'image/png', size: 10 }, enc('\x89PNG'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/pdf/i);
  });

  it('rejects renamed non-PDF content', () => {
    const r = validatePdfFile(good, enc('<html>not a pdf</html>'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/not a valid pdf/i);
  });

  it('does not find the header beyond the first 1024 bytes', () => {
    const head = new Uint8Array(2000).fill(0x20);
    head.set(enc('%PDF-1.4'), 1500);
    expect(validatePdfFile(good, head).ok).toBe(false);
  });

  it('rejects files over the size limit', () => {
    const r = validatePdfFile({ ...good, size: MAX_FILE_BYTES + 1 }, pdfHead);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/larger|limit/i);
    expect(validatePdfFile({ ...good, size: MAX_FILE_BYTES }, pdfHead).ok).toBe(true);
  });

  it('rejects malformed input objects', () => {
    expect(validatePdfFile({ name: 5, type: 'x', size: 1 } as never, pdfHead).ok).toBe(false);
  });
});
