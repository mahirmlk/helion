import type { StateCreator } from 'zustand';
import type { AppStore } from '../types.js';

export type OverlayKind = 'commandCenter' | 'globalSearch' | 'newSession' | 'onboarding' | null;

export type OverlaysState = {
  activeOverlay: OverlayKind;
  openOverlay(kind: Exclude<OverlayKind, null>): void;
  closeOverlay(): void;
};

export const createOverlaysSlice: StateCreator<AppStore, [], [], OverlaysState> = (set) => ({
  activeOverlay: null,

  openOverlay(kind) {
    set({ activeOverlay: kind });
  },

  closeOverlay() {
    set({ activeOverlay: null });
  },
});
