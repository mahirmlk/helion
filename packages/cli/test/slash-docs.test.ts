import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/commands/slash.js';

// The slash-command reference is documentation, so it drifts: it claimed 60
// commands when the CLI implements 49. These tests make the drift a test
// failure instead of a line nobody notices.
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const docPath = path.join(repoRoot, 'docs', 'cli', 'slash-commands.md');
const tuiDocPath = path.join(repoRoot, 'docs', 'cli', 'tui.md');

const doc = readFileSync(docPath, 'utf8');
const documented = [...doc.matchAll(/^\|\s*`(\/[a-z0-9_-]+)/gm)].map((m) => m[1]!.slice(1));

describe('the slash-command reference', () => {
  it('documents every implemented command', () => {
    const missing = COMMANDS.map((c) => c.name).filter((name) => !documented.includes(name));
    expect(missing).toEqual([]);
  });

  it('documents nothing that is not implemented', () => {
    const implemented = new Set(COMMANDS.map((c) => c.name));
    const extra = documented.filter((name) => !implemented.has(name));
    expect(extra).toEqual([]);
  });

  it('counts the commands correctly', () => {
    // The prose at the top of the reference has to agree with the table.
    const claimed = doc.match(/In-chat commands \((\d+) total\)/)?.[1];
    expect(claimed).toBe(String(COMMANDS.length));
    expect(documented.length).toBe(COMMANDS.length);
  });

  it('gives every command exactly one row', () => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const name of documented) {
      if (seen.has(name)) dupes.push(name);
      seen.add(name);
    }
    expect(dupes).toEqual([]);
  });

  it('the TUI guide counts the commands correctly too', () => {
    const tui = readFileSync(tuiDocPath, 'utf8');
    const claimed = tui.match(/(\d+) slash commands/)?.[1];
    expect(claimed).toBe(String(COMMANDS.length));
  });
});
