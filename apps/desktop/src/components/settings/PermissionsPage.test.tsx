import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const revokeProjectPermissionsMock = vi.hoisted(() => vi.fn());

vi.mock('../../state/ipc.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/ipc.js')>();
  return { ...actual, revokeProjectPermissions: revokeProjectPermissionsMock };
});

import { loadString } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';
import { PermissionsPage } from './PermissionsPage.js';

const STORAGE_KEY = 'helion.settings.v1';

function segmentedButton(groupLabel: string, label: string): HTMLButtonElement | undefined {
  const group = screen.getByRole('radiogroup', { name: groupLabel });
  return Array.from(group.querySelectorAll('button')).find((b) => b.textContent === label);
}

beforeEach(() => {
  window.localStorage.clear();
  revokeProjectPermissionsMock.mockReset();
  useAppStore.setState({ prefs: {}, sessionAllowedActions: [], cwd: '/project', running: false });
});

afterEach(() => cleanup());

describe('PermissionsPage', () => {
  it('keeps unapplied category controls disabled', () => {
    render(<PermissionsPage />);
    fireEvent.click(segmentedButton('Files permission level', 'Always deny')!);
    expect(segmentedButton('Files permission level', 'Always deny')!.disabled).toBe(true);
    expect(useAppStore.getState().prefs['perm:files']).toBeUndefined();
    expect(loadString(STORAGE_KEY)).toBeNull();
    expect(
      screen.getByText(/Category preferences are saved but do not change runtime policy/),
    ).toBeDefined();
  });

  it('reset requires confirmation and then clears category levels', () => {
    useAppStore.setState({ prefs: { 'perm:files': 'always-deny' } });
    render(<PermissionsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear saved category preferences' }));
    expect(screen.getByRole('dialog')).toBeDefined();
    expect(useAppStore.getState().prefs['perm:files']).toBe('always-deny');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useAppStore.getState().prefs['perm:files']).toBe('always-deny');
    fireEvent.click(screen.getByRole('button', { name: 'Clear saved category preferences' }));
    fireEvent.click(screen.getByRole('dialog').querySelectorAll('button')[1]!);
    expect(useAppStore.getState().prefs['perm:files']).toBeUndefined();
  });

  it('lists recent action approvals from this chat session', () => {
    useAppStore.setState({
      sessionAllowedActions: [
        { key: 'shell:git-status', tool: 'shell', detail: 'run git status in C:/repo' },
      ],
    });
    render(<PermissionsPage />);
    expect(
      screen.getByText(/Allowed for this chat: shell — run git status in C:\/repo/),
    ).toBeDefined();
  });

  it('confirms before revoking persistent approvals for the current project', async () => {
    revokeProjectPermissionsMock.mockResolvedValue('Revoked persistent permissions for /project.');
    render(<PermissionsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Forget project approvals' }));
    expect(screen.getByRole('dialog', { name: 'Forget project approvals' })).toBeDefined();
    expect(revokeProjectPermissionsMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Forget approvals' }));

    await waitFor(() => {
      expect(revokeProjectPermissionsMock).toHaveBeenCalledWith('/project');
      expect(screen.getByRole('status').textContent).toContain('Revoked persistent permissions');
    });
  });

  it('disables project revocation while an agent run is active', () => {
    useAppStore.setState({ running: true });
    render(<PermissionsPage />);

    expect(screen.getByRole('button', { name: 'Forget project approvals' })).toHaveProperty(
      'disabled',
      true,
    );
  });
});
