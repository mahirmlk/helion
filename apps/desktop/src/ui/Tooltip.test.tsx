// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IconButton } from './IconButton.js';
import { Tooltip } from './Tooltip.js';

afterEach(() => {
  cleanup();
});

describe('Tooltip', () => {
  it('shows the label on focus and hides on blur', () => {
    render(
      <Tooltip label="Editor settings">
        <button type="button">Settings</button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'Settings' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Editor settings');
    fireEvent.blur(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows the label on hover and hides on leave', () => {
    render(
      <Tooltip label="Editor settings">
        <button type="button">Settings</button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'Settings' });
    fireEvent.mouseEnter(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Editor settings');
    fireEvent.mouseLeave(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('IconButton', () => {
  it('renders an aria-label and a focus tooltip with the label', () => {
    const onClick = vi.fn();
    render(<IconButton label="Toggle sidebar" onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Toggle sidebar' });
    expect(button.getAttribute('aria-label')).toBe('Toggle sidebar');
    fireEvent.focus(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Toggle sidebar');
    fireEvent.blur(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('forwards clicks', () => {
    const onClick = vi.fn();
    render(<IconButton label="Toggle sidebar" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
