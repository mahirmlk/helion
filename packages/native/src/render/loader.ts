// RenderCore loader.
//
// Prefers the Rust napi-rs addon (built by `bun run build:native`) and falls
// back to the TypeScript implementation when the `.node` file is absent or
// cannot be loaded. Both backends satisfy the same `RenderCore` interface.
//
// Unlike `loadNativeCore`, the render addon surface is a namespace of factory
// methods (`createScreen`, `createScheduler`, ...). Detection checks for that
// surface rather than a single tokenizer function.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { arch, platform } from 'node:process';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import type { RenderCore } from './core.js';
import { TsRenderCore } from './ts-render.js';

let cached: RenderCore | null = null;

export function loadRenderCore(): Promise<RenderCore> {
  if (cached !== null) return Promise.resolve(cached);
  return tryLoadRust().then((core) => {
    cached = core ?? new TsRenderCore();
    return cached;
  });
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

async function tryLoadRust(): Promise<RenderCore | null> {
  for (const candidate of renderAddonCandidates()) {
    try {
      const mod = (await import(/* @vite-ignore */ pathToFileURL(candidate).href)) as {
        default?: Partial<RenderCore>;
      };
      if (mod.default && typeof mod.default.createScreen === 'function') {
        return mod.default as RenderCore;
      }
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/** Resolve the addon's candidate paths, pinned to this package's root. */
export function renderAddonCandidates(): string[] {
  const srcDir = dirname(fileURLToPath(import.meta.url));
  const pkgRoot = join(srcDir, '..', '..');
  const archSpecific = join(pkgRoot, `helion-native.${platform}-${arch}.node`);
  const candidates: string[] = [];
  if (existsSync(archSpecific)) candidates.push(archSpecific);
  for (const name of ['index.node', 'native.node', 'helion-native.node']) {
    if (existsSync(join(pkgRoot, name))) candidates.push(join(pkgRoot, name));
  }
  return candidates;
}
