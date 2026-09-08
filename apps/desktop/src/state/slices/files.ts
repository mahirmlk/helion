import type { StateCreator } from 'zustand';
import type { AppStore } from '../types.js';

export type FilesSort = 'name' | 'modified';

export type FilesState = {
  treeRefreshToken: number;
  sort: FilesSort;
  requestTreeRefresh(): void;
  setSort(sort: FilesSort): void;
};

export const createFilesSlice: StateCreator<AppStore, [], [], FilesState> = (set) => ({
  treeRefreshToken: 0,
  sort: 'name',

  requestTreeRefresh() {
    set((s) => ({ treeRefreshToken: s.treeRefreshToken + 1 }));
  },

  setSort(sort) {
    set({ sort });
  },
});
