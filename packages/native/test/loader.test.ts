import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addonCandidates } from '../src/loader.js';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('addonCandidates', () => {
  it('only ever returns paths inside the package root (no `..` traversal)', () => {
    const candidates = addonCandidates();
    const allowed = new Set(['index.node', 'native.node', 'helion-native.node']);
    for (const cand of candidates) {
      expect(cand.startsWith(`${pkgRoot}/`) || cand.startsWith(`${pkgRoot}\\`)).toBe(true);
      const name = cand.replace(`${pkgRoot}/`, '').replace(`${pkgRoot}\\`, '');
      const isArchSpecific = /^helion-native\.(win32|linux|darwin)-(x64|arm64|ia32)$/.test(name);
      expect(isArchSpecific || allowed.has(name)).toBe(true);
      expect(name).not.toContain('..');
    }
  });
});
