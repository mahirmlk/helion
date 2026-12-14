import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AdvancedPage } from './AdvancedPage.js';

afterEach(() => cleanup());

describe('AdvancedPage honest summaries', () => {
  it('does not present unwired logging or diagnostics controls', () => {
    render(<AdvancedPage />);
    expect(screen.queryByRole('combobox', { name: 'Log level' })).toBeNull();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.getByText(/no diagnostic-bundle export/i)).toBeTruthy();
  });
});
