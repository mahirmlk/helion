import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PrivacyPage } from './PrivacyPage.js';

afterEach(() => cleanup());

describe('PrivacyPage telemetry control', () => {
  it('keeps telemetry visibly unavailable until telemetry is implemented', () => {
    render(<PrivacyPage />);

    expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Telemetry is not available yet.')).toBeTruthy();
    expect(screen.getByText('Telemetry is not implemented. Nothing is sent today.')).toBeTruthy();
  });
});
