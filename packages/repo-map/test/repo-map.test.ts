import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type RankedSymbol,
  buildRepoMap,
  extractSymbolsFromFile,
  formatRepoMap,
  rankSymbols,
} from '../src/index.js';

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-repomap-'));
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('extractSymbolsFromFile', () => {
  it('finds exported functions', async () => {
    const file = path.join(tmpRoot, 'a.ts');
    await fsp.writeFile(
      file,
      `export function greet() { return 'hi'; }\nexport async function fetchData() {}\n`,
    );
    const syms = await extractSymbolsFromFile(file);
    const names = syms.map((s) => s.name);
    expect(names).toContain('greet');
    expect(names).toContain('fetchData');
  });

  it('finds classes and interfaces', async () => {
    const file = path.join(tmpRoot, 'b.ts');
    await fsp.writeFile(
      file,
      'export class User {}\nexport interface Config {}\nexport type ID = string;\n',
    );
    const syms = await extractSymbolsFromFile(file);
    const byName = new Map(syms.map((s) => [s.name, s.kind]));
    expect(byName.get('User')).toBe('class');
    expect(byName.get('Config')).toBe('interface');
    expect(byName.get('ID')).toBe('type');
  });

  it('finds methods inside classes', async () => {
    const file = path.join(tmpRoot, 'c.ts');
    await fsp.writeFile(
      file,
      'export class Service {\n  public start() {}\n  private stop() {}\n}\n',
    );
    const syms = await extractSymbolsFromFile(file);
    const names = syms.map((s) => s.name);
    expect(names).toContain('Service');
    expect(names).toContain('start');
    expect(names).toContain('stop');
  });

  it('finds arrow-function exports', async () => {
    const file = path.join(tmpRoot, 'd.ts');
    await fsp.writeFile(
      file,
      `export const handler = () => 'hi';\nexport const handler2 = async () => {}\n`,
    );
    const syms = await extractSymbolsFromFile(file);
    const names = syms.map((s) => s.name);
    expect(names).toContain('handler');
    expect(names).toContain('handler2');
  });

  it('returns empty array for nonexistent file', async () => {
    const syms = await extractSymbolsFromFile(path.join(tmpRoot, 'missing.ts'));
    expect(syms).toEqual([]);
  });
});

describe('buildRepoMap', () => {
  it('walks the project and extracts from supported files only', async () => {
    await fsp.mkdir(path.join(tmpRoot, 'src'), { recursive: true });
    await fsp.writeFile(path.join(tmpRoot, 'src', 'a.ts'), 'export function a() {}');
    await fsp.writeFile(path.join(tmpRoot, 'src', 'b.md'), 'no symbols here');
    await fsp.mkdir(path.join(tmpRoot, 'node_modules', 'pkg'), { recursive: true });
    await fsp.writeFile(
      path.join(tmpRoot, 'node_modules', 'pkg', 'c.ts'),
      'export function c() {}',
    );
    const syms = await buildRepoMap({ root: tmpRoot });
    const names = syms.map((s) => s.name);
    expect(names).toContain('a');
    expect(names).not.toContain('c');
  });
});

describe('rankSymbols', () => {
  it('puts frequently-referenced symbols first', () => {
    const symbols = [
      { name: 'A', kind: 'function' as const, file: 'a.ts', line: 1, signature: 'A()' },
      { name: 'A', kind: 'function' as const, file: 'b.ts', line: 1, signature: 'A()' },
      { name: 'A', kind: 'function' as const, file: 'c.ts', line: 1, signature: 'A()' },
      { name: 'B', kind: 'function' as const, file: 'a.ts', line: 5, signature: 'B()' },
    ];
    const ranked = rankSymbols(symbols, {}, 10);
    const fileOrder = ranked.map((s) => s.file);
    expect(fileOrder[0]).toBe('a.ts');
  });

  it('boosts symbols in recent files', () => {
    const symbols = [
      { name: 'A', kind: 'function' as const, file: 'a.ts', line: 1, signature: 'A()' },
      { name: 'B', kind: 'function' as const, file: 'b.ts', line: 1, signature: 'B()' },
    ];
    const ranked = rankSymbols(symbols, { recentFiles: new Set(['b.ts']) });
    expect(ranked[0]?.file).toBe('b.ts');
  });

  it('caps results at maxEntries', () => {
    const symbols = Array.from({ length: 50 }, (_, i) => ({
      name: `sym${i}`,
      kind: 'function' as const,
      file: `f${i}.ts`,
      line: 1,
      signature: `sym${i}()`,
    }));
    const ranked = rankSymbols(symbols, {}, 10);
    expect(ranked.length).toBeLessThanOrEqual(10);
  });
});

describe('formatRepoMap', () => {
  it('groups by file with symbol info', () => {
    const symbols: RankedSymbol[] = [
      { name: 'A', kind: 'function', file: 'a.ts', line: 1, signature: 'A()', score: 5 },
      { name: 'B', kind: 'class', file: 'a.ts', line: 10, signature: 'class B', score: 3 },
      { name: 'C', kind: 'function', file: 'c.ts', line: 1, signature: 'C()', score: 4 },
    ];
    const out = formatRepoMap(symbols);
    expect(out).toContain('a.ts:');
    expect(out).toContain('c.ts:');
    expect(out).toContain('function A');
    expect(out).toContain('class B');
    expect(out).toContain('(L1)');
  });

  it('returns empty string for empty input', () => {
    expect(formatRepoMap([])).toBe('');
  });
});
