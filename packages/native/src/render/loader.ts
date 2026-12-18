// RenderCore uses the TypeScript implementation. The Rust addon is deferred
// until its performance and cross-platform release contract is established.

import type { RenderCore } from './core.js';
import { TsRenderCore } from './ts-render.js';

let cached: RenderCore | null = null;

export function loadRenderCore(): Promise<RenderCore> {
  if (cached !== null) return Promise.resolve(cached);
  cached = new TsRenderCore();
  return Promise.resolve(cached);
}

/** Synchronous accessor — returns the always-available TS core. */
export function getRenderCore(): RenderCore {
  if (cached !== null) return cached;
  return new TsRenderCore();
}

export function isRenderBackend(): 'rust' | 'ts' {
  return cached?.backend ?? 'ts';
}

export function resetRenderCore(): void {
  cached = null;
}
