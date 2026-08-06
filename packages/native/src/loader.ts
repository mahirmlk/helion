// NativeCore loader.
//
// Prefers the Rust napi-rs addon (built by `bun run build:native`), and falls
// back to the TypeScript implementation when the `.node` file is absent or
// cannot be loaded. Both backends satisfy the same `NativeCore` interface.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { arch, platform } from 'node:process';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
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
  for (const candidate of addonCandidates()) {
    try {
      const mod = (await import(/* @vite-ignore */ pathToFileURL(candidate).href)) as {
        default?: NativeCore;
      };
      if (mod.default && typeof mod.default.countTokens === 'function') {
        return mod.default;
      }
    } catch {
      // try the next candidate
    }
  }
  return null;
}

// Resolve the addon's candidate paths. Only ever returns files inside this
// package's own root — never walks `..`/`.` from an application-relative cwd,
// so a planted `helion-native.node` higher up the chain cannot be imported.
export function addonCandidates(): string[] {
  const srcDir = dirname(fileURLToPath(import.meta.url));
  const pkgRoot = join(srcDir, '..');
  const archSpecific = join(pkgRoot, `helion-native.${platform}-${arch}.node`);
  const candidates: string[] = [];
  // Prefer the current platform/arch build; only fall back to the aliases that
  // live in the same pinned directory.
  if (existsSync(archSpecific)) candidates.push(archSpecific);
  for (const name of ['index.node', 'native.node', 'helion-native.node']) {
    if (existsSync(join(pkgRoot, name))) candidates.push(join(pkgRoot, name));
  }
  return candidates;
}
