// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => undefined),
}));

import type { Artifact } from '../../state/slices/artifacts.js';
import { useAppStore } from '../../state/store.js';
import { ArtifactsView } from './ArtifactsView.js';

const artifact: Artifact = {
  id: 'artifact-1',
  kind: 'report',
  title: 'Weekly summary',
  createdAt: 1_000,
};

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    artifacts: [artifact],
    changedFiles: [],
    id: null,
  });
});

describe('ArtifactsView', () => {
  it('opens only files from the current session, even when another project has the same relative path', () => {
    useAppStore.setState({
      id: 'new',
      changedFiles: ['src/result.ts'],
      artifacts: [{ ...artifact, sessionId: 'old', path: 'src/result.ts' }],
    });
    render(<ArtifactsView />);
    expect(screen.queryByText('Weekly summary')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open artifact' }));
    expect(useAppStore.getState().activeTabId).toBe('src/result.ts');
    expect(useAppStore.getState().route).toEqual({ name: 'files' });
  });
  it('requires confirmation before removing an artifact from the list', async () => {
    render(<ArtifactsView />);
    expect(screen.getByText('Weekly summary')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Remove from list' }));

    const dialog = await screen.findByRole('dialog', { name: 'Remove from list' });
    expect(
      screen.getByText('Remove "Weekly summary" from the list? The file on disk is unchanged.'),
    ).toBeDefined();
    expect(dialog).toBeDefined();

    // Artifact still present before confirming.
    expect(useAppStore.getState().artifacts.map((a) => a.id)).toEqual(['artifact-1']);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Remove from list' })).toBeNull();
    expect(useAppStore.getState().artifacts).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Remove from list' }));
    await screen.findByRole('dialog', { name: 'Remove from list' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(useAppStore.getState().artifacts).toHaveLength(0);
    });
    expect(screen.queryByRole('dialog', { name: 'Remove from list' })).toBeNull();
  });
});
