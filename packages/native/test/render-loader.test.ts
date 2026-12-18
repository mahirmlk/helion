import { describe, expect, it } from 'vitest';
import { isRenderBackend, loadRenderCore, resetRenderCore } from '../src/render/loader.js';

describe('RenderCore backend', () => {
  it('uses the supported TypeScript backend', async () => {
    resetRenderCore();
    const core = await loadRenderCore();
    expect(core.backend).toBe('ts');
    expect(isRenderBackend()).toBe('ts');
  });

  it('reuses the initialized backend until reset', async () => {
    resetRenderCore();
    const first = await loadRenderCore();
    expect(await loadRenderCore()).toBe(first);
  });
});
