import { z } from 'zod';
import { MAX_FILE_BYTES } from '@/lib/constants';

const fileSchema = z.object({
  name: z.string(),
  type: z.string(),
  size: z.number(),
});

export type ValidationResult = { ok: true } | { ok: false; message: string };

/** Pure check of a candidate PDF: extension/mime AND `%PDF-` magic in the first 1024 bytes. */
export function validatePdfFile(file: { name: string; type: string; size: number }, head: Uint8Array): ValidationResult {
  const parsed = fileSchema.safeParse(file);
  if (!parsed.success) return { ok: false, message: 'That does not look like a valid file.' };
  const { name, type, size } = parsed.data;
  if (size === 0) return { ok: false, message: 'This file is empty (0 bytes).' };
  const extOk = /\.pdf$/i.test(name.trim());
  const mimeOk = type === 'application/pdf' || type === 'application/x-pdf';
  if (!extOk && !mimeOk) return { ok: false, message: 'Only PDF files are supported. Please choose a file ending in .pdf.' };
  if (size > MAX_FILE_BYTES) {
    return { ok: false, message: `This file is larger than the ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB limit.` };
  }
  const n = Math.min(head.length, 1024);
  const needle = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  let found = false;
  for (let i = 0; i + needle.length <= n && !found; i++) {
    let m = true;
    for (let j = 0; j < needle.length; j++) if (head[i + j] !== needle[j]) { m = false; break; }
    found = m;
  }
  if (!found) return { ok: false, message: 'This file is not a valid PDF (missing the PDF header). It may be renamed or damaged.' };
  return { ok: true };
}
