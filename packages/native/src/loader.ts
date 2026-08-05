// NativeCore loader.
//
// Prefers the Rust napi-rs addon (built by `bun run build:native`), and falls
// back to the TypeScript implementation when the `.node` file is absent or
// cannot be loaded. Both backends satisfy the same `NativeCore` interface.

import type { NativeCore } from './core.js';
import { TsNativeCore } from './ts-core.js';

let cached: NativeCore | null = null;

export async function loadNativeCore(): Promise<NativeCore> {
  if (cached !== null) return cached;
  cached = (await tryLoadRust()) ?? new TsNativeCore();
  return cached;
}

export function isNativeBackend(): boolean {
  return cached?.backend === 'rust';
}

export function resetNativeCore(): void {
  cached = null;
}

async function tryLoadRust(): Promise<NativeCore | null> {
  // The addon is emitted next to this package at build time. Try the most
  // likely names across platforms.
  let resolved: string[];
  try {
    const candidates = [
      '../index.node',
      '../native.node',
      '../helion-native.node',
      './index.node',
      './native.node',
      './helion-native.node',
    ];
    resolved = [];
    for (const candidate of candidates) {
      try {
        const url = import.meta.resolve?.(candidate);
        const str = url == null ? '' : url;
        if (str) resolved.push(str);
      } catch {
        // keep going
      }
    }
  } catch {
    resolved = [];
  }

  for (const candidate of resolved) {
    try {
      const mod = (await import(/* @vite-ignore */ candidate)) as { default?: NativeCore };
      if (mod.default && typeof mod.default.countTokens === 'function') {
        return mod.default;
      }
    } catch {
      // try the next candidate
    }
  }
  return null;
}
