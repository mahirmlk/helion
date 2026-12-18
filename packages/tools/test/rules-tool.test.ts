import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringifyToolResult } from '@helion/agent-core';
import { FileStore } from '@helion/fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RULES_PATH, createUpdateRulesTool } from '../src/index.js';
import { executeAuthorized } from './authorized-execute.js';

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
    const args = { rule: 'Use Vitest for all tests.' };
    const out = await executeAuthorized(tool, args);

    expect(stringifyToolResult(out!)).toContain(DEFAULT_RULES_PATH);
    const content = await fsp.readFile(path.join(tmpDir, DEFAULT_RULES_PATH), 'utf8');
    expect(content).toContain('Use Vitest for all tests.');
  });

  it('keeps existing rules when appending', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    await fsp.writeFile(path.join(tmpDir, DEFAULT_RULES_PATH), '- First rule\n', 'utf8');

    const tool = createUpdateRulesTool(fs);
    await executeAuthorized(tool, { rule: 'Second rule.' });

    const content = await fsp.readFile(path.join(tmpDir, DEFAULT_RULES_PATH), 'utf8');
    expect(content).toContain('First rule');
    expect(content).toContain('Second rule');
  });

  it('replaces the whole rules file with action=replace', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    await fsp.writeFile(path.join(tmpDir, DEFAULT_RULES_PATH), '- Old rule\n', 'utf8');

    const tool = createUpdateRulesTool(fs);
    await executeAuthorized(tool, { rule: 'New only this rule.', action: 'replace' });

    const content = await fsp.readFile(path.join(tmpDir, DEFAULT_RULES_PATH), 'utf8');
    expect(content).not.toContain('Old rule');
    expect(content).toContain('New only this rule');
  });

  it('errors on a missing rule argument', async () => {
    const tool = createUpdateRulesTool(fs);
    const out = await executeAuthorized(tool, {});
    expect(out?.type).toBe('error');
    if (out?.type === 'error') expect(out.code).toBe('E_INVALID_ARGUMENTS');
    expect(stringifyToolResult(out!)).toContain('non-empty rule');
  });

  it('writes inside the project root via the FileStore path jail', async () => {
    const tool = createUpdateRulesTool(fs);
    await executeAuthorized(tool, { rule: 'some rule' });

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

    const out = await executeAuthorized(tool, { rule: 'Bulldoze everything.' });
    expect(out?.type).toBe('error');
    if (out?.type === 'error') expect(out.code).toBe('E_STALE_GROUNDING');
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
    await executeAuthorized(tool, { rule: 'Journaled rule.' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path.replace(/\\/g, '/')).toBe(DEFAULT_RULES_PATH);
    expect(seen[0]?.nextContent).toContain('Journaled rule.');
  });

  it('preserves an external rule edit that lands after observation', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    const rulesFile = path.join(tmpDir, DEFAULT_RULES_PATH);
    await fsp.writeFile(rulesFile, '- Existing convention\n', 'utf8');
    const applyEdit = fs.applyEdit.bind(fs);
    vi.spyOn(fs, 'applyEdit').mockImplementation(async (edit, options) => {
      await fsp.writeFile(rulesFile, '- External edit\n', 'utf8');
      return applyEdit(edit, options);
    });

    const tool = createUpdateRulesTool(fs);
    const out = await executeAuthorized(tool, { rule: 'New convention.' });

    expect(stringifyToolResult(out!)).toContain('File changed since it was read');
    expect(await fsp.readFile(rulesFile, 'utf8')).toBe('- External edit\n');
  });

  it('preserves an external rule file created after observation', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    const rulesFile = path.join(tmpDir, DEFAULT_RULES_PATH);
    const applyEdit = fs.applyEdit.bind(fs);
    vi.spyOn(fs, 'applyEdit').mockImplementation(async (edit, options) => {
      await fsp.writeFile(rulesFile, '- External create\n', 'utf8');
      return applyEdit(edit, options);
    });

    const tool = createUpdateRulesTool(fs);
    const out = await executeAuthorized(tool, { rule: 'New convention.' });

    expect(stringifyToolResult(out!)).toContain('File changed since it was read');
    expect(await fsp.readFile(rulesFile, 'utf8')).toBe('- External create\n');
  });

  it('does not persist rules if the run is aborted after reading the current file', async () => {
    await fsp.mkdir(path.join(tmpDir, '.helion'), { recursive: true });
    const rulesFile = path.join(tmpDir, DEFAULT_RULES_PATH);
    await fsp.writeFile(rulesFile, '- Existing rule\n', 'utf8');
    const observed = await fs.readWithStat(DEFAULT_RULES_PATH);
    let releaseRead!: (value: typeof observed) => void;
    const readGate = new Promise<typeof observed>((resolve) => {
      releaseRead = resolve;
    });
    vi.spyOn(fs, 'readWithStat').mockReturnValueOnce(readGate);
    const applyEdit = vi.spyOn(fs, 'applyEdit');
    const controller = new AbortController();
    const tool = createUpdateRulesTool(fs);
    const pending = executeAuthorized(
      tool,
      { rule: 'Cancelled rule.' },
      {
        cwd: tmpDir,
        env: process.env as Record<string, string>,
        abortSignal: controller.signal,
        permissions: { check: async () => 'allow' },
      },
    );

    await vi.waitFor(() => expect(fs.readWithStat).toHaveBeenCalledWith(DEFAULT_RULES_PATH));
    controller.abort();
    releaseRead(observed);

    await expect(pending).rejects.toThrow('run was cancelled');
    expect(applyEdit).not.toHaveBeenCalled();
    expect(await fsp.readFile(rulesFile, 'utf8')).toBe('- Existing rule\n');
  });
});
