// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Popover } from './Popover.js';

afterEach(() => {
  cleanup();
});

describe('Popover', () => {
  it('renders nothing when closed', () => {
    render(
      <Popover open={false} onClose={() => {}}>
        popover content
      </Popover>,
    );
    expect(screen.queryByText('popover content')).toBeNull();
  });

  it('renders content when open', () => {
    render(
      <Popover open onClose={() => {}}>
        popover content
      </Popover>,
    );
    expect(screen.getByText('popover content')).toBeDefined();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <Popover open onClose={onClose}>
        popover content
      </Popover>,
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on mousedown outside', () => {
    const onClose = vi.fn();
    render(
      <div>
        <div data-testid="outside" />
        <Popover open onClose={onClose}>
          popover content
        </Popover>
      </div>,
    );
    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open on mousedown inside', () => {
    const onClose = vi.fn();
    render(
      <Popover open onClose={onClose}>
        <button type="button">inside action</button>
      </Popover>,
    );
    fireEvent.mouseDown(screen.getByRole('button', { name: 'inside action' }));
    expect(onClose).not.toHaveBeenCalled();
  });
});
