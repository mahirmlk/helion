import type { StateCreator } from 'zustand';
import type { AppStore } from '../types.js';

export type TerminalTab = {
  id: string;
  name: string;
};

export type TerminalState = {
  available: boolean;
  terminals: TerminalTab[];
  activeTerminalId: string | null;
  setAvailable(available: boolean): void;
  addTerminal(name: string): void;
  closeTerminal(id: string): void;
  setActiveTerminal(id: string): void;
};

export const createTerminalSlice: StateCreator<AppStore, [], [], TerminalState> = (set, get) => ({
  available: false,
  terminals: [],
  activeTerminalId: null,

  setAvailable(available) {
    set({ available });
  },

  addTerminal(name) {
    const id = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({
      terminals: [...s.terminals, { id, name }],
      activeTerminalId: id,
    }));
  },

  closeTerminal(id) {
    set((s) => {
      const terminals = s.terminals.filter((t) => t.id !== id);
      const activeTerminalId =
        s.activeTerminalId === id
          ? terminals.length > 0
            ? terminals[terminals.length - 1]!.id
            : null
          : s.activeTerminalId;
      return { terminals, activeTerminalId };
    });
  },

  setActiveTerminal(id) {
    set({ activeTerminalId: id });
  },
});
