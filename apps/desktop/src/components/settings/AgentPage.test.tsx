import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentPage } from './AgentPage.js';

afterEach(() => cleanup());

describe('AgentPage runtime-backed controls', () => {
  it('disables preferences that the runtime does not apply', () => {
    render(<AgentPage />);

    expect(
      screen.getAllByRole('switch').every((control) => (control as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(
      (screen.getByRole('spinbutton', { name: 'Max iterations' }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/These saved preferences do not change execution yet/)).toBeTruthy();
  });
});
