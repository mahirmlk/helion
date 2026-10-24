import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findMentions, mentionSummary, resolveMentions } from '../src/lib/mentions.js';

describe('findMentions', () => {
  it('finds simple file mentions', () => {
    const out = findMentions('look at @src/index.ts please');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ target: 'src/index.ts', kind: 'file' });
  });

  it('finds several mentions and deduplicates', () => {
    const out = findMentions('@a.ts and @b.ts and @a.ts again');
    expect(out).toHaveLength(2);
  });

  it('strips trailing sentence punctuation', () => {
    const out = findMentions('see @README.md.');
    expect(out[0]?.target).toBe('README.md');
  });

  it('supports quoted paths with spaces', () => {
    const out = findMentions('check @"my notes.md" now');
    expect(out[0]?.target).toBe('my notes.md');
  });

  it('supports escaped spaces', () => {
    const out = findMentions('check @my\\ notes.md now');
    expect(out[0]?.target).toBe('my notes.md');
  });

  it('recognizes agent names and skips reading them', () => {
    const out = findMentions('@augur why is this failing', ['augur', 'critic']);
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe('agent');
  });

  it('ignores emails', () => {
    const out = findMentions('mail me at bob@example.com');
    expect(out).toHaveLength(0);
  });

  it('finds a mention at the start of the text', () => {
    const out = findMentions('@src/index.ts is the entry');
    expect(out).toHaveLength(1);
    expect(out[0]?.target).toBe('src/index.ts');
  });

  it('returns empty for no mentions', () => {
    expect(findMentions('plain text')).toHaveLength(0);
  });
});

describe('resolveMentions', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'helion-mentions-'));
    await writeFile(path.join(dir, 'hello.txt'), 'hi there', 'utf8');
    await mkdir(path.join(dir, 'sub'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('attaches file content in a context block', async () => {
    const blocks = await resolveMentions('explain @hello.txt', dir);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.block).toContain('<context_file path="hello.txt">');
    expect(blocks[0]?.block).toContain('hi there');
  });

  it('marks missing files instead of throwing', async () => {
    const blocks = await resolveMentions('explain @nope.txt', dir);
    expect(blocks[0]?.block).toContain('error="not found"');
  });

  it('refuses paths outside the workspace', async () => {
    const blocks = await resolveMentions('explain @../outside.txt', dir);
    expect(blocks[0]?.block).toContain('error="outside the workspace"');
  });

  it('reports directories', async () => {
    const blocks = await resolveMentions('list @sub', dir);
    expect(blocks[0]?.block).toContain('error="is a directory"');
  });
});

describe('mentionSummary', () => {
  it('summarizes attached and missing files', () => {
    const summary = mentionSummary([
      { mention: { raw: 'a', target: 'a', kind: 'file' }, block: '<context_file path="a">' },
      {
        mention: { raw: 'b', target: 'b', kind: 'file' },
        block: '<context_file path="b" error="not found"/>',
      },
      { mention: { raw: 'augur', target: 'augur', kind: 'agent' } },
    ]);
    expect(summary).toBe('1 file attached · 1 missing');
  });

  it('is empty when nothing attached', () => {
    expect(mentionSummary([{ mention: { raw: 'augur', target: 'augur', kind: 'agent' } }])).toBe(
      '',
    );
  });
});
