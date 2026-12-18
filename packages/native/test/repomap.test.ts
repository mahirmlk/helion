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
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-native-repomap-'));
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('extractSymbolsFromFile', () => {
  it('finds exported functions, classes, interfaces, and types', async () => {
    const file = path.join(tmpRoot, 'a.ts');
    await fsp.writeFile(
      file,
      [
        'export function greet() {}',
        'export const handler = () => {}',
        'export class User {}',
        'export interface Config {}',
        'export type ID = string;',
      ].join('\n'),
    );
    const syms = await extractSymbolsFromFile(file);
    const byName = new Map(syms.map((s) => [s.name, s.kind]));
    expect(byName.get('greet')).toBe('function');
    expect(byName.get('handler')).toBe('function');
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
    expect(names).toContain('start');
    expect(names).toContain('stop');
  });

  it('returns empty for a missing file', async () => {
    expect(await extractSymbolsFromFile(path.join(tmpRoot, 'missing.ts'))).toEqual([]);
  });
});

describe('buildRepoMap', () => {
  it('walks the project and excludes node_modules', async () => {
    await fsp.mkdir(path.join(tmpRoot, 'src'), { recursive: true });
    await fsp.writeFile(path.join(tmpRoot, 'src', 'a.ts'), 'export function a() {}');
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

  it('excludes sensitive and gitignored files before parsing or caching symbols', async () => {
    await fsp.writeFile(path.join(tmpRoot, '.gitignore'), 'ignored.ts\n', 'utf8');
    await fsp.writeFile(
      path.join(tmpRoot, '.env'),
      'export const SECRET_TOKEN = "sk-abcdefghijklmnopqrstuvwxyz123456";',
      'utf8',
    );
    await fsp.writeFile(path.join(tmpRoot, 'ignored.ts'), 'export function ignored() {}', 'utf8');
    await fsp.writeFile(path.join(tmpRoot, 'visible.ts'), 'export function visible() {}', 'utf8');

    const symbols = await buildRepoMap({ root: tmpRoot });
    const serialized = JSON.stringify(symbols);
    expect(symbols.map((symbol) => symbol.name)).toContain('visible');
    expect(serialized).not.toContain('SECRET_TOKEN');
    expect(serialized).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(symbols.map((symbol) => symbol.name)).not.toContain('ignored');
  });

  it('reuses the cache on a second run for unchanged files', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'a.ts'), 'export function a() {}');
    const first = await buildRepoMap({ root: tmpRoot });
    const second = await buildRepoMap({ root: tmpRoot });
    expect(first.map((s) => s.name)).toContain('a');
    expect(second.map((s) => s.name)).toEqual(first.map((s) => s.name));
  });

  it('picks up new symbols after a file changes', async () => {
    const file = path.join(tmpRoot, 'a.ts');
    const original = 'export function a() {}';
    const changed = 'export function b() {}';
    expect(changed.length).toBe(original.length);
    await fsp.writeFile(file, original);
    await buildRepoMap({ root: tmpRoot });
    await fsp.writeFile(file, changed);
    const syms = await buildRepoMap({ root: tmpRoot });
    expect(syms.map((s) => s.name)).toContain('b');
  });
});

describe('rankSymbols', () => {
  it('puts symbols in recent files first', () => {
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

  it('ranks referenced symbols over isolated ones', () => {
    const symbols = [
      { name: 'A', kind: 'function' as const, file: 'a.ts', line: 1, signature: 'A()' },
      { name: 'A', kind: 'function' as const, file: 'b.ts', line: 1, signature: 'A()' },
      { name: 'A', kind: 'function' as const, file: 'c.ts', line: 1, signature: 'A()' },
      { name: 'B', kind: 'function' as const, file: 'd.ts', line: 1, signature: 'B()' },
    ];
    const ranked = rankSymbols(symbols, {}, 10);
    expect(ranked[0]?.name).toBe('A');
  });
});

describe('formatRepoMap', () => {
  it('groups by file with kind and line info', () => {
    const symbols: RankedSymbol[] = [
      { name: 'A', kind: 'function', file: 'a.ts', line: 1, signature: 'A()', score: 5 },
      { name: 'B', kind: 'class', file: 'a.ts', line: 10, signature: 'class B', score: 3 },
    ];
    const out = formatRepoMap(symbols);
    expect(out).toContain('a.ts:');
    expect(out).toContain('function A');
    expect(out).toContain('class B');
    expect(out).toContain('(L1)');
  });

  it('returns empty for empty input', () => {
    expect(formatRepoMap([])).toBe('');
  });
});
