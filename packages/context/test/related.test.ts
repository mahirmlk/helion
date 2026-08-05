import { describe, expect, it } from 'vitest';
import { RelatedFileResolver, type RepoSnapshot, namingPairs, references } from '../src/related.js';
import { ApproxTokenizer } from '../src/tokenizer.js';

const FILES = [
  'src/foo.ts',
  'src/foo.test.ts',
  'src/foo.css',
  'src/bar.ts',
  'src/bar.test.ts',
  'src/components/Button.tsx',
  'src/components/Button.css',
  'src/components/Button.test.tsx',
  'src/components/Button.stories.tsx',
  'src/utils/format.ts',
  'src/utils/format.test.ts',
  'README.md',
];

const CONTENT: Record<string, string> = {
  'src/foo.ts': "import { format } from './utils/format';\nexport const x = 1;\n",
  'src/components/Button.tsx':
    "import React from 'react';\nexport const Button = () => <button />;\n",
};

function snapshot(inContext: string[]): RepoSnapshot {
  return {
    inContext,
    files: FILES,
    readFile: async (p) => CONTENT[p] ?? null,
  };
}

describe('namingPairs', () => {
  it('finds same-stem test siblings', () => {
    const pairs = namingPairs('src/foo.ts', FILES);
    expect(pairs).toContain('src/foo.test.ts');
  });

  it('pairs a source file with its style sheet', () => {
    const pairs = namingPairs('src/components/Button.tsx', FILES);
    expect(pairs).toContain('src/components/Button.css');
  });

  it('pairs a test file back to its source', () => {
    const pairs = namingPairs('src/foo.test.ts', FILES);
    expect(pairs).toContain('src/foo.ts');
  });

  it('deduplicates candidates', () => {
    const pairs = namingPairs('src/components/Button.tsx', FILES);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('returns only candidates that exist', () => {
    const pairs = namingPairs('src/missing.ts', FILES);
    expect(pairs).toHaveLength(0);
  });
});

describe('references', () => {
  it('finds files referenced via relative import', () => {
    const refs = references(CONTENT['src/foo.ts']!, 'src/foo.ts', FILES);
    expect(refs).toContain('src/utils/format.ts');
  });

  it('resolves index.ts fallbacks', () => {
    const refs = references("import { x } from './index';", 'src/a/b.ts', ['src/a/index.ts']);
    expect(refs).toContain('src/a/index.ts');
  });

  it('ignores non-existent references', () => {
    const refs = references("import { x } from './nope';", 'src/foo.ts', FILES);
    expect(refs).toHaveLength(0);
  });
});

describe('RelatedFileResolver', () => {
  it('auto-includes naming-pair and reference files', async () => {
    const resolver = new RelatedFileResolver(null, { maxFiles: 3 });
    const related = await resolver.resolve(snapshot(['src/foo.ts']));
    expect(related.map((r) => r.path)).toContain('src/foo.test.ts');
    expect(related.map((r) => r.path)).toContain('src/utils/format.ts');
  });

  it('caps results at maxFiles', async () => {
    const resolver = new RelatedFileResolver(null, { maxFiles: 2 });
    const related = await resolver.resolve(snapshot(['src/components/Button.tsx']));
    expect(related.length).toBeLessThanOrEqual(2);
  });

  it('caps total content at maxTokens', async () => {
    const tokenizer = new ApproxTokenizer();
    const resolver = new RelatedFileResolver(tokenizer, { maxTokens: 5 });
    const big: Record<string, string> = {
      'src/utils/format.ts': 'x'.repeat(2000),
    };
    const related = await resolver.resolve({
      inContext: ['src/foo.ts'],
      files: FILES,
      readFile: async (p) => big[p] ?? CONTENT[p] ?? null,
    });
    let total = 0;
    for (const r of related) {
      if (r.content) total += tokenizer.count(r.content);
    }
    expect(total).toBeLessThanOrEqual(5);
    expect(related.length).toBeLessThanOrEqual(3);
  });

  it('deduplicates across sources', async () => {
    const resolver = new RelatedFileResolver(null, { maxFiles: 3 });
    const related = await resolver.resolve({
      inContext: ['src/foo.test.ts'],
      files: FILES,
      readFile: async (p) => CONTENT[p] ?? null,
    });
    const paths = related.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('uses repo-map edges', async () => {
    const resolver = new RelatedFileResolver(null, { maxFiles: 1 });
    const related = await resolver.resolve({
      inContext: ['src/data.json'],
      files: [...FILES, 'src/data.json'],
      repoMap: new Map([['src/data.json', ['src/utils/format.ts']]]),
    });
    expect(related[0]?.path).toBe('src/utils/format.ts');
    expect(related[0]?.source).toBe('repo-map');
  });

  it('uses session-memory hits with highest priority', async () => {
    const resolver = new RelatedFileResolver(null, { maxFiles: 1 });
    const related = await resolver.resolve({
      inContext: ['src/bar.ts'],
      files: FILES,
      sessionMemory: ['src/bar.test.ts'],
    });
    expect(related[0]?.source).toBe('session-memory');
  });

  it('returns empty when nothing is in context', async () => {
    const resolver = new RelatedFileResolver(null);
    const related = await resolver.resolve(snapshot([]));
    expect(related).toHaveLength(0);
  });
});
