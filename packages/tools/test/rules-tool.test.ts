import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringifyToolResult } from '@helion/agent-core';
import { FileStore } from '@helion/fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_RULES_PATH, createUpdateRulesTool } from '../src/index.js';

let tmpDir: string;
let fs: FileStore;

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-rules-'));
  fs = await FileStore.create(tmpDir);
});

afterEach(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('update_project_rules', () => {
  it('appends a rule to the rules file on first use', async () => {
    const tool = createUpdateRulesTool(fs);
    const out = await tool.execute({ rule: 'Use Vitest for all tests.' });

    expect(stringifyToolResult(out!)).toContain(DEFAULT_RULES_PATH);
    const content = await fsp.readFile(path.join(tmpDir, DEFAULT_RULES_PATH), 'utf8');
    expect(content).toContain('Use Vitest for all tests.');
  });

  it('keeps existing rules when appending', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    await fsp.writeFile(path.join(tmpDir, DEFAULT_RULES_PATH), '- First rule\n', 'utf8');

    const tool = createUpdateRulesTool(fs);
    await tool.execute({ rule: 'Second rule.' });

    const content = await fsp.readFile(path.join(tmpDir, DEFAULT_RULES_PATH), 'utf8');
    expect(content).toContain('First rule');
    expect(content).toContain('Second rule');
  });

  it('replaces the whole rules file with action=replace', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    await fsp.writeFile(path.join(tmpDir, DEFAULT_RULES_PATH), '- Old rule\n', 'utf8');

    const tool = createUpdateRulesTool(fs);
    await tool.execute({ rule: 'New only this rule.', action: 'replace' });

    const content = await fsp.readFile(path.join(tmpDir, DEFAULT_RULES_PATH), 'utf8');
    expect(content).not.toContain('Old rule');
    expect(content).toContain('New only this rule');
  });

  it('errors on a missing rule argument', async () => {
    const tool = createUpdateRulesTool(fs);
    const out = await tool.execute({});
    expect(stringifyToolResult(out!)).toContain('non-empty rule');
  });

  it('writes inside the project root via the FileStore path jail', async () => {
    const tool = createUpdateRulesTool(fs);
    await tool.execute({ rule: 'some rule' });

    const abs = path.join(tmpDir, DEFAULT_RULES_PATH);
    expect(path.resolve(abs).startsWith(path.resolve(tmpDir) + path.sep)).toBe(true);
    const st = await fsp.stat(abs);
    expect(st.isFile()).toBe(true);
  });

  it('a grounded tool refuses to overwrite rules it has not read', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    await fsp.writeFile(path.join(tmpDir, DEFAULT_RULES_PATH), '- Existing convention\n', 'utf8');
    const { GroundingTracker } = await import('@helion/fs');
    const grounding = new GroundingTracker(tmpDir);
    const tool = createUpdateRulesTool(fs, { grounding });

    const out = await tool.execute({ rule: 'Bulldoze everything.' });
    expect(stringifyToolResult(out!)).toContain('You must call read');
    const content = await fsp.readFile(path.join(tmpDir, DEFAULT_RULES_PATH), 'utf8');
    expect(content).toBe('- Existing convention\n');
  });

  it('rule updates go through the mutation journal (undoable)', async () => {
    const seen: Array<{ path: string; nextContent: string }> = [];
    fs.setMutationJournal({
      recordPreImage: async (r) => void seen.push({ path: r.path, nextContent: r.nextContent }),
    });
    const tool = createUpdateRulesTool(fs);
    await tool.execute({ rule: 'Journaled rule.' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path.replace(/\\/g, '/')).toBe(DEFAULT_RULES_PATH);
    expect(seen[0]?.nextContent).toContain('Journaled rule.');
  });
});
