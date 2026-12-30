import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { getSidecarStatus } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { useSidecarStatus } from './AppShell.js';

vi.mock('../../state/ipc.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../state/ipc.js')>()),
  getSidecarStatus: vi.fn(),
}));

const idle = {
  binaryPresent: true,
  connected: false,
  ready: false,
  sessionId: null,
  generation: 0,
};

afterEach(() => {
  cleanup();
  useAppStore.setState({ id: null, startingSession: false });
  vi.resetAllMocks();
});

it('tracks the native sidecar from idle through session acknowledgement and close', async () => {
  const read = vi.mocked(getSidecarStatus).mockResolvedValue(idle);
  const { result } = renderHook(useSidecarStatus);
  await waitFor(() => expect(result.current).toBe('idle'));
  act(() => useAppStore.setState({ startingSession: true }));
  await waitFor(() => expect(result.current).toBe('starting'));
  read.mockResolvedValueOnce({ ...idle, connected: true, ready: true, sessionId: 'new' });
  act(() => useAppStore.setState({ id: 'new', startingSession: false }));
  await waitFor(() => expect(result.current).toBe('ready'));
  act(() => useAppStore.setState({ id: null }));
  await waitFor(() => expect(result.current).toBe('idle'));
});

it('keeps a missing executable distinct from an idle sidecar', async () => {
  vi.mocked(getSidecarStatus).mockResolvedValue({ ...idle, binaryPresent: false });
  const { result } = renderHook(useSidecarStatus);
  await waitFor(() => expect(result.current).toBe('missing'));
});
