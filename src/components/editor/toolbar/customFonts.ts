import { create } from 'zustand';

export interface CustomFont {
  /** CSS family name registered in document.fonts. */
  name: string;
  fileName: string;
  /** Original font file, embedded (subset) on export. */
  bytes: Uint8Array;
}

interface CustomFontState {
  fonts: CustomFont[];
  add: (f: CustomFont) => void;
}

/** Fonts loaded by the user: shown in the editor and embedded (subset) on export. */
export const useCustomFonts = create<CustomFontState>((set) => ({
  fonts: [],
  add: (f) => set((s) => ({ fonts: [...s.fonts.filter((x) => x.name !== f.name), f] })),
}));

export async function loadCustomFont(file: File): Promise<CustomFont> {
  if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error('Choose a .ttf, .otf or .woff font file.');
  const data = await file.arrayBuffer();
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, ' ').trim() || 'Custom font';
  const name = `${base} (custom)`;
  const face = new FontFace(name, data);
  await face.load();
  document.fonts.add(face);
  const font = { name, fileName: file.name, bytes: new Uint8Array(data) };
  useCustomFonts.getState().add(font);
  return font;
}
