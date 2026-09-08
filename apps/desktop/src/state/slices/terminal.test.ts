import { beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../store.js';

beforeEach(() => {
  useAppStore.setState({ available: false, terminals: [], activeTerminalId: null });
});

describe('terminal slice', () => {
  it('starts unavailable with no terminals', () => {
    const state = useAppStore.getState();
    expect(state.available).toBe(false);
    expect(state.terminals).toHaveLength(0);
  });

  it('setAvailable flips the availability flag', () => {
    useAppStore.getState().setAvailable(true);
    expect(useAppStore.getState().available).toBe(true);
    useAppStore.getState().setAvailable(false);
    expect(useAppStore.getState().available).toBe(false);
  });

  it('addTerminal registers a terminal and activates it', () => {
    useAppStore.getState().addTerminal('Terminal 1');
    const state = useAppStore.getState();
    expect(state.terminals).toHaveLength(1);
    expect(state.terminals[0]!.name).toBe('Terminal 1');
    expect(state.activeTerminalId).toBe(state.terminals[0]!.id);
  });

  it('closeTerminal removes the terminal and reactivates the last one', () => {
    useAppStore.getState().addTerminal('one');
    useAppStore.getState().addTerminal('two');
    const first = useAppStore.getState().terminals[0]!;
    useAppStore.getState().closeTerminal(first.id);
    const state = useAppStore.getState();
    expect(state.terminals).toHaveLength(1);
    expect(state.activeTerminalId).toBe(state.terminals[0]!.id);
  });
});
