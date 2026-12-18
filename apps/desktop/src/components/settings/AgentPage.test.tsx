import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentPage } from './AgentPage.js';

afterEach(() => cleanup());

describe('AgentPage effective-state summaries', () => {
  it('presents no unapplied preference controls', () => {
    render(<AgentPage />);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.queryByRole('spinbutton', { name: 'Max iterations' })).toBeNull();
    expect(screen.getByText(/10 minutes of execution|10 min execution/)).toBeTruthy();
  });
});
