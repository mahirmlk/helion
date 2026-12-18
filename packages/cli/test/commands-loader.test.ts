import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sandboxAvailable } from '@helion/shell';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCustomCommands, parseCommandFile, renderCommand } from '../src/lib/commands-loader.js';

/**
 * The shell snippets in a command file run inside the OS sandbox.
 *
 * Where the platform's mechanism is available the snippet really runs; where
 * it is not, the snippet is refused and the test says so.
 */
const sandboxOk = sandboxAvailable({ backend: 'auto' } as never).available;

let tmp: string;
let savedEnv: NodeJS.ProcessEnv;
beforeEach(async () => {
  savedEnv = { ...process.env };
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-cmds-'));
  process.env.HELION_CONFIG_DIR = tmp;
});
afterEach(async () => {
  process.env = savedEnv;
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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

  it('refuses shell snippets in project commands unless HELION_ALLOW_PROJECT_SHELL=1', async () => {
    const prev = process.env.HELION_ALLOW_PROJECT_SHELL;
    try {
      process.env.HELION_ALLOW_PROJECT_SHELL = undefined;
      const raw = '---\ndescription: t\nagent: build\nsubtask: false\n---\n!`echo pwned`';
      const project = parseCommandFile(raw, 't', '/tmp/t.md', 'project')!;
      const disabled = await renderCommand(project, '', tmp);
      expect(disabled.text).toContain('[shell execution disabled for project commands]');
      expect(disabled.text).not.toContain('pwned');

      process.env.HELION_ALLOW_PROJECT_SHELL = '1';
      const allowed = await renderCommand(project, '', tmp);
      if (sandboxOk) {
        expect(allowed.text).toContain('pwned');
      } else {
        // The snippet is allowed, but the sandbox cannot be created on this
        // machine, so it is refused rather than run.
        expect(allowed.text).toContain('[shell refused');
        expect(allowed.text).not.toContain('pwned');
      }
    } finally {
      if (prev === undefined) process.env.HELION_ALLOW_PROJECT_SHELL = undefined;
      else process.env.HELION_ALLOW_PROJECT_SHELL = prev;
    }
  });

  it.skipIf(!sandboxOk)('still runs shell snippets for user-scope commands', async () => {
    const raw = '---\ndescription: t\nagent: build\nsubtask: false\n---\n!`echo user-shell-ok`';
    const cmd = parseCommandFile(raw, 't', '/tmp/t.md', 'user')!;
    // Purpose-built workspace (L5): the repo root can contain multiply
    // linked build output that makes AppContainer preflight refuse the
    // launch for reasons unrelated to this test.
    const rendered = await renderCommand(cmd, '', tmp);
    expect(rendered.text).toContain('user-shell-ok');
  });

  it('refuses a user-scope shell snippet when the sandbox cannot be created', async () => {
    if (sandboxOk) return;
    const raw = '---\ndescription: t\nagent: build\nsubtask: false\n---\n!`echo user-shell-ok`';
    const cmd = parseCommandFile(raw, 't', '/tmp/t.md', 'user')!;
    const rendered = await renderCommand(cmd, '', tmp);
    expect(rendered.text).toContain('[shell refused');
    expect(rendered.text).not.toContain('user-shell-ok');
  }, 30_000);

  it('refuses @file references outside the workspace', async () => {
    // The workspace is a dedicated directory under the temp root, so the
    // "outside" fixture is outside it regardless of where tmpdir lives
    // (a redirected TEMP inside the repository must not flip the result).
    const workspace = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-outside-ws-'));
    const outside = path.join(os.tmpdir(), `helion-test-outside-${process.pid}.txt`);
    await fsp.writeFile(outside, 'SECRET OUTSIDE', 'utf8');
    try {
      const raw = `---
description: t
agent: build
subtask: false
---
@${outside}`;
      const cmd = parseCommandFile(raw, 't', '/tmp/t.md', 'project')!;
      const rendered = await renderCommand(cmd, '', workspace);
      expect(rendered.text).toContain('[outside workspace]');
      expect(rendered.text).not.toContain('SECRET OUTSIDE');
    } finally {
      await fsp.rm(outside, { force: true, maxRetries: 5, retryDelay: 50 });
      await fsp.rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('registers project skills as slash commands with template expansion', async () => {
    await fsp.mkdir(path.join(tmp, '.helion', 'skills'), { recursive: true });
    await fsp.writeFile(
      path.join(tmp, '.helion', 'skills', 'demo-skill.md'),
      '---\ndescription: Demo skill\n---\nDo the thing with $ARGUMENTS',
      'utf8',
    );
    const loaded = await loadCustomCommands({ cwd: tmp });
    const skill = loaded.commands.get('demo-skill');
    expect(skill).toBeDefined();
    expect(skill?.frontmatter.description).toBe('Demo skill');
    const rendered = await renderCommand(skill!, 'some args', tmp);
    expect(rendered.text).toContain('Do the thing with some args');
  });

  it('omits sensitive @file references', async () => {
    const secret = path.join(tmp, 'helion-test-commands.secret');
    await fsp.writeFile(secret, 'COMMAND_SECRET_SENTINEL', 'utf8');
    try {
      const raw = `---\ndescription: t\nagent: build\nsubtask: false\n---\n@${secret}`;
      const cmd = parseCommandFile(raw, 't', '/tmp/t.md', 'project')!;
      const rendered = await renderCommand(cmd, '', tmp);
      expect(rendered.text).toContain('[sensitive file omitted]');
      expect(rendered.text).not.toContain('COMMAND_SECRET_SENTINEL');
    } finally {
      await fsp.rm(secret, { force: true });
    }
  });

  it('labels an outside sensitive-shaped @file as sensitive, never leaking it', async () => {
    const workspace = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-outside-ws-'));
    const outside = path.join(os.tmpdir(), `helion-test-outside-secret-${process.pid}.secret`);
    await fsp.writeFile(outside, 'OUTSIDE_SECRET_SENTINEL', 'utf8');
    try {
      const raw = `---\ndescription: t\nagent: build\nsubtask: false\n---\n@${outside}`;
      const cmd = parseCommandFile(raw, 't', '/tmp/t.md', 'project')!;
      const rendered = await renderCommand(cmd, '', workspace);
      expect(rendered.text).toContain('[sensitive file omitted]');
      expect(rendered.text).not.toContain('OUTSIDE_SECRET_SENTINEL');
    } finally {
      await fsp.rm(outside, { force: true, maxRetries: 5, retryDelay: 50 });
      await fsp.rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('omits sensitive files reached through a symlink', async ({ skip }) => {
    const secret = path.join(tmp, 'helion-test-commands.secret');
    const alias = path.join(tmp, 'helion-test-commands-alias.txt');
    await fsp.writeFile(secret, 'COMMAND_SECRET_SENTINEL', 'utf8');
    try {
      try {
        await fsp.symlink(secret, alias);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EPERM') {
          skip('the current Windows account cannot create file symlinks');
        }
        throw error;
      }
      const symlinkCommand = parseCommandFile(
        `---\ndescription: t\nagent: build\nsubtask: false\n---\n@${alias}`,
        't',
        '/tmp/t.md',
        'project',
      )!;
      const symlinkRendered = await renderCommand(symlinkCommand, '', tmp);
      expect(symlinkRendered.text).toContain('[sensitive file omitted]');
      expect(symlinkRendered.text).not.toContain('COMMAND_SECRET_SENTINEL');
    } finally {
      await fsp.rm(alias, { force: true });
      await fsp.rm(secret, { force: true });
    }
  });
});
