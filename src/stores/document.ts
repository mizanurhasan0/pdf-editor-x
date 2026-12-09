import { create } from 'zustand';
import type { DocumentMeta } from '@/types/editor';
import type { RenderEngine } from '@/engine/render/types';

export type DocStatus = 'idle' | 'loading' | 'ready' | 'error';

interface DocumentState {
  meta: DocumentMeta | null;
  /** Original PDF bytes (never mutated). Null for documents with only blank pages. */
  bytes: Uint8Array | null;
  /** Rendering engine for the original PDF. Kept in state so components can reach it. */
  engine: RenderEngine | null;
  status: DocStatus;
  /** 0..1 while loading */
  progress: number;
  stage: string;
  error: string | null;
  /** Error code 'password' etc. so the UI can tailor the message. */
  errorCode: string | null;
  set: (p: Partial<DocumentState>) => void;
  rename: (name: string) => void;
  reset: () => void;
}

export const useDocumentStore = create<DocumentState>((set) => ({
  meta: null, bytes: null, engine: null, status: 'idle', progress: 0, stage: '', error: null, errorCode: null,
  set: (p) => set(p),
  rename: (name) => set((s) => (s.meta ? { meta: { ...s.meta, name: name.trim() || s.meta.name } } : s)),
  reset: () => set({ meta: null, bytes: null, engine: null, status: 'idle', progress: 0, stage: '', error: null, errorCode: null }),
}));
