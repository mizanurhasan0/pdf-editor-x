import type { FontFamilyId } from '@/types/editor';

export interface FontGuess {
  family: FontFamilyId;
  bold: boolean;
  italic: boolean;
  /** Name without the "ABCDEF+" subset prefix. */
  cleanName: string;
  subset: boolean;
}

/**
 * Map a PDF font name (e.g. "ABCDEE+Arial-BoldMT") to the closest family the editor can
 * draw AND embed on export. Falls back to Helvetica/Times/Courier by detected style.
 */
export function guessFont(rawName: string | undefined, hints: { serif?: boolean; mono?: boolean; bold?: boolean; italic?: boolean } = {}): FontGuess {
  const name = rawName ?? '';
  const subset = /^[A-Z]{6}\+/.test(name);
  const cleanName = name.replace(/^[A-Z]{6}\+/, '');
  const n = cleanName.toLowerCase().replace(/[\s_-]/g, '');
  const bold = hints.bold ?? /bold|black|heavy|demi$/.test(n);
  const italic = hints.italic ?? /italic|oblique|kursiv/.test(n);

  let family: FontFamilyId;
  if (/bengali|bangla|siyam|kalpurush|nikosh|solaimanlipi/.test(n)) family = 'Noto Sans Bengali';
  else if (/courier|mono|consolas|menlo|typewriter|lucidaconsole/.test(n) || hints.mono) family = 'Courier New';
  else if (/georgia|gelasio/.test(n)) family = 'Georgia';
  else if (/verdana|dejavusans|tahoma/.test(n)) family = 'Verdana';
  else if (/roboto/.test(n)) family = 'Roboto';
  else if (/opensans/.test(n)) family = 'Open Sans';
  else if (/lato/.test(n)) family = 'Lato';
  else if (/montserrat/.test(n)) family = 'Montserrat';
  else if (/times|garamond|minion|palatino|cambria|serif|book|roman|baskerville|caslon|didot|bodoni|merriweather|lora/.test(n) && !/sans/.test(n)) family = 'Times New Roman';
  else if (/helvetica|nimbus/.test(n)) family = 'Helvetica';
  else if (/arial/.test(n)) family = 'Arial';
  else if (hints.serif) family = 'Times New Roman';
  else family = 'Arial';
  return { family, bold, italic, cleanName: cleanName || 'Unknown', subset };
}
