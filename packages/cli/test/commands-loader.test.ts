import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCustomCommands, parseCommandFile, renderCommand } from '../src/lib/commands-loader.js';

let tmp: string;
let savedEnv: NodeJS.ProcessEnv;
beforeEach(async () => {
  savedEnv = { ...process.env };
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-cmds-'));
  process.env.HELION_CONFIG_DIR = tmp;
});
afterEach(async () => {
  process.env = savedEnv;
  await fsp.rm(tmp, { recursive: true, force: true });
});

describe('parseCommandFile', () => {
  it('parses a minimal command file', () => {
    const raw = `---
description: Say hi
agent: build
subtask: false
---

Hello $ARGUMENTS`;
    const cmd = parseCommandFile(raw, 'greet', '/tmp/greet.md', 'project');
    expect(cmd?.name).toBe('greet');
    expect(cmd?.frontmatter.description).toBe('Say hi');
    expect(cmd?.frontmatter.agent).toBe('build');
    expect(cmd?.frontmatter.subtask).toBe(false);
    expect(cmd?.body).toBe('Hello $ARGUMENTS');
  });

  it('defaults to general agent when missing', () => {
    const raw = `---
description: x
subtask: true
---
body`;
    const cmd = parseCommandFile(raw, 'x', '/tmp/x.md', 'project');
    expect(cmd?.frontmatter.agent).toBe('general');
    expect(cmd?.frontmatter.subtask).toBe(true);
  });

  it('returns null for malformed frontmatter', () => {
    expect(parseCommandFile('no frontmatter here', 'x', '/tmp/x.md', 'project')).toBeNull();
  });

  it('returns null when description is missing', () => {
    const raw = `---
agent: build
---
body`;
    expect(parseCommandFile(raw, 'x', '/tmp/x.md', 'project')).toBeNull();
  });
});

describe('loadCustomCommands', () => {
  it('loads commands from the project directory', async () => {
    const dir = path.join(process.cwd(), '.helion', 'commands');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, 'greet.md'),
      `---
description: Say hi
agent: build
subtask: false
---
hi $1`,
      'utf8',
    );
    const { commands, conflicts } = await loadCustomCommands({ cwd: process.cwd() });
    expect(commands.has('greet')).toBe(true);
    expect(conflicts).toEqual([]);
    await fsp.rm(dir, { recursive: true, force: true });
  });

  it('detects conflicts with built-in command names', async () => {
    const dir = path.join(process.cwd(), '.helion', 'commands');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, 'help.md'),
      `---
description: override help
agent: general
subtask: false
---
help body`,
      'utf8',
    );
    const { conflicts } = await loadCustomCommands({ cwd: process.cwd() });
    expect(conflicts).toContain('help');
    await fsp.rm(dir, { recursive: true, force: true });
  });

  it('loads inline commands from the inline option', async () => {
    const inline = {
      run:
        `---
description: run tests
agent: build
subtask: false
---
!` +
        '`bun test`' +
        '`',
    };
    const { commands } = await loadCustomCommands({ inline });
    expect(commands.has('run')).toBe(true);
  });
});

describe('renderCommand', () => {
  it('replaces $ARGUMENTS and $1..$N', async () => {
    const raw = `---
description: t
agent: build
subtask: false
---
Hello $ARGUMENTS — first: $1, second: $2`;
    const cmd = parseCommandFile(raw, 't', '/tmp/t.md', 'project')!;
    const rendered = await renderCommand(cmd, 'world foo bar', process.cwd());
    expect(rendered.text).toBe('Hello world foo bar — first: world, second: foo');
  });

  it('inlines file content for @path tokens', async () => {
    const file = path.join(process.cwd(), 'helion-test-inline.txt');
    await fsp.writeFile(file, 'INLINED CONTENT', 'utf8');
    const raw = `---
description: t
agent: build
subtask: false
---
@${file}

body`;
    const cmd = parseCommandFile(raw, 't', '/tmp/t.md', 'project')!;
    const rendered = await renderCommand(cmd, '', process.cwd());
    expect(rendered.text).toContain('INLINED CONTENT');
    await fsp.rm(file, { force: true });
  });
});
