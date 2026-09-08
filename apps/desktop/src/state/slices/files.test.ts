import { beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../store.js';

beforeEach(() => {
  useAppStore.setState({ treeRefreshToken: 0, sort: 'name' });
  window.localStorage.clear();
});

describe('files slice', () => {
  it('starts with a zero refresh token and name sort', () => {
    const state = useAppStore.getState();
    expect(state.treeRefreshToken).toBe(0);
    expect(state.sort).toBe('name');
  });

  it('requestTreeRefresh increments the token', () => {
    useAppStore.getState().requestTreeRefresh();
    expect(useAppStore.getState().treeRefreshToken).toBe(1);
    useAppStore.getState().requestTreeRefresh();
    expect(useAppStore.getState().treeRefreshToken).toBe(2);
  });

  it('setSort switches the sort mode', () => {
    useAppStore.getState().setSort('modified');
    expect(useAppStore.getState().sort).toBe('modified');
    useAppStore.getState().setSort('name');
    expect(useAppStore.getState().sort).toBe('name');
  });
});
