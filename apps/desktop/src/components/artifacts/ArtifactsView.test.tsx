// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => undefined),
}));

import { ArtifactsView } from './ArtifactsView.js';
import { useAppStore } from '../../state/store.js';
import type { Artifact } from '../../state/slices/artifacts.js';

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
  it('requires confirmation before deleting an artifact', async () => {
    render(<ArtifactsView />);
    expect(screen.getByText('Weekly summary')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Delete artifact' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete artifact' });
    expect(
      screen.getByText('Delete "Weekly summary"? This cannot be undone.'),
    ).toBeDefined();
    expect(dialog).toBeDefined();

    // Artifact still present before confirming.
    expect(useAppStore.getState().artifacts.map((a) => a.id)).toEqual(['artifact-1']);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete artifact' })).toBeNull();
    expect(useAppStore.getState().artifacts).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Delete artifact' }));
    await screen.findByRole('dialog', { name: 'Delete artifact' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(useAppStore.getState().artifacts).toHaveLength(0);
    });
    expect(screen.queryByRole('dialog', { name: 'Delete artifact' })).toBeNull();
  });
});
