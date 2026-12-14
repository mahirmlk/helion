// NativeCore uses the TypeScript implementation. The Rust addon is deferred
// until its performance and cross-platform release contract is established.

import type { NativeCore } from './core.js';
import { TsNativeCore } from './ts-core.js';

let cached: NativeCore | null = null;

export async function loadNativeCore(): Promise<NativeCore> {
  if (cached !== null) return cached;
  cached = new TsNativeCore();
  return cached;
}

export function isNativeBackend(): boolean {
  return cached?.backend === 'rust';
}

export function resetNativeCore(): void {
  cached = null;
}
