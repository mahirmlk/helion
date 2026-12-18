import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../state/store.js';
import { PermissionModal } from './PermissionModal.js';

beforeEach(() => {
  useAppStore.setState({
    cwd: 'C:/workspace',
    pendingPermission: {
      requestId: 'request-1',
      actionKey: 'mcp:create_issue',
      tool: 'other',
      detail: 'use create_issue (from mcp github) {"title":"release issue"…',
      reason: 'Create an issue',
      receivedAt: 1,
      workspace: 'C:/workspace',
      origin: 'mcp',
      source: 'github',
      argsJson: JSON.stringify({ title: 'release issue', body: 'full issue description' }, null, 2),
    },
  });
});

afterEach(() => cleanup());

describe('<PermissionModal />', () => {
  it('shows the project, external tool source, and full arguments before persistent approval', () => {
    render(<PermissionModal />);

    expect(screen.getByText('C:/workspace')).toBeDefined();
    expect(screen.getByText('mcp · github')).toBeDefined();
    const persistentApproval = screen.getByRole('button', {
      name: 'Always allow this exact action in this project',
    });
    expect(persistentApproval).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Allow once' })).toHaveProperty('disabled', false);
    expect(
      screen
        .getByText(/full issue description/)
        .closest('details')
        ?.hasAttribute('open'),
    ).toBe(false);

    fireEvent.click(screen.getByText('Review full tool arguments'));

    expect(screen.getByText(/full issue description/)).toBeDefined();
    expect(persistentApproval).toHaveProperty('disabled', false);
  });
});
