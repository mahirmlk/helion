import { describe, expect, it } from 'vitest';
import { mergeSummary } from '../src/summary.js';

describe('mergeSummary', () => {
  it('uses the new summary when there is no previous summary', () => {
    expect(mergeSummary(null, 'recent')).toBe('recent');
  });

  it('keeps prior summary content when appending a newer summary', () => {
    expect(mergeSummary('prior', 'recent')).toBe('prior\n\n--- More recent ---\nrecent');
  });
});
