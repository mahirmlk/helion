import { describe, expect, it } from 'vitest';
import { isNativeBackend, loadNativeCore, resetNativeCore } from '../src/loader.js';

describe('NativeCore backend', () => {
  it('uses the supported TypeScript backend', async () => {
    resetNativeCore();
    const core = await loadNativeCore();
    expect(core.backend).toBe('ts');
    expect(isNativeBackend()).toBe(false);
  });

  it('reuses the initialized backend until reset', async () => {
    resetNativeCore();
    const first = await loadNativeCore();
    expect(await loadNativeCore()).toBe(first);
  });
});
