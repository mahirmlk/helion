import { describe, expect, it } from 'vitest';
import {
  completeArgumentValue,
  enterHint,
  resolveDispatch,
  resolveSlashToken,
} from '../src/commands/resolve-action.js';

describe('completeArgumentValue (slash arg Tab completion)', () => {
  const models = ['claude-sonnet', 'gpt-5', 'gpt-5-mini'];

  it('completes a partial argument case-insensitively', () => {
    expect(completeArgumentValue('/model gp', models)).toBe('/model gpt-5');
    expect(completeArgumentValue('/model GPT-5-M', models)).toBe('/model gpt-5-mini');
  });

  it('completes the first candidate for an empty partial', () => {
    expect(completeArgumentValue('/model ', models)).toBe('/model claude-sonnet');
  });

  it('returns null outside argument position or without a match', () => {
    expect(completeArgumentValue('/model', models)).toBeNull();
    expect(completeArgumentValue('hello', models)).toBeNull();
    expect(completeArgumentValue('/model zz', models)).toBeNull();
    expect(completeArgumentValue('/model gpt-5', models)).toBeNull();
  });
});
import { COMMANDS, findCommand, matchCommands, suggestCommand } from '../src/commands/slash.js';

describe('registry completeness (HELION_TUI §6, C01–C49)', () => {
  it('holds 49 built-ins and 13 aliases, all resolvable by name and alias', () => {
    expect(COMMANDS).toHaveLength(49);
    const aliases = COMMANDS.flatMap((c) => c.aliases ?? []);
    expect(aliases).toHaveLength(13);
    for (const cmd of COMMANDS) {
      expect(findCommand(cmd.name)?.name).toBe(cmd.name);
      expect(findCommand(cmd.name.toUpperCase())?.name).toBe(cmd.name);
      for (const alias of cmd.aliases ?? []) {
        expect(findCommand(alias)?.name).toBe(cmd.name);
      }
      expect(matchCommands('').some((c) => c.name === cmd.name)).toBe(true);
    }
  });
});

describe('matchCommands (alias-aware ranked list)', () => {
  it('includes alias matches the old name-prefix filter missed (/ca)', () => {
    const names = matchCommands('ca').map((c) => c.name);
    expect(names[0]).toBe('context-add');
  });

  it('puts the exact alias match first (/n, /m)', () => {
    expect(matchCommands('n')[0]?.name).toBe('new');
    expect(matchCommands('m')[0]?.name).toBe('model');
  });

  it('returns the full list for an empty prefix (no 14-row truncation)', () => {
    expect(matchCommands('').length).toBeGreaterThan(40);
  });

  it('is deterministic and registry-ordered within groups', () => {
    const a = matchCommands('re').map((c) => c.name);
    const b = matchCommands('re').map((c) => c.name);
    expect(a).toEqual(b);
    expect(a).toEqual(['redo', 'refactor', 'rename', 'resume', 'review']);
  });

  it('matches model before models for /m', () => {
    const names = matchCommands('m').map((c) => c.name);
    expect(names.indexOf('model')).toBeLessThan(names.indexOf('models'));
  });
});

describe('suggestCommand', () => {
  it('suggests the closest command', () => {
    expect(suggestCommand('hepl')).toBe('help');
    expect(suggestCommand('modle')).toBe('model');
  });

  it('falls back to help for nonsense', () => {
    expect(suggestCommand('zzzzqq')).toBe('help');
  });
});

describe('resolveSlashToken (typed Enter semantics)', () => {
  it('dispatches exact aliases on first Enter (/n)', () => {
    expect(resolveSlashToken('n', 'new', false)).toEqual({ kind: 'run', id: 'new' });
  });

  it('dispatches case-insensitive exact names (/HELP)', () => {
    expect(resolveSlashToken('HELP', 'help', false)).toEqual({ kind: 'run', id: 'help' });
  });

  it('matches /model ahead of /models', () => {
    expect(resolveSlashToken('model', 'model', false).kind).toBe('fill'); // requires <name>
    expect(resolveSlashToken('m', 'model', false)).toEqual({
      kind: 'fill',
      draft: '/model ',
      hint: 'Enter Choose',
    });
  });

  it('fills partial input with the selected row (/re)', () => {
    const outcome = resolveSlashToken('re', 'redo', false);
    expect(outcome.kind).toBe('fill');
    if (outcome.kind === 'fill') {
      expect(outcome.draft).toBe('/redo');
      expect(outcome.hint).toBe('Enter Fill');
    }
  });

  it('fills the navigated row instead of the exact typed token', () => {
    // Typed "/new" (exact) but the user arrowed away to /models: fill it.
    const outcome = resolveSlashToken('new', 'models', true);
    expect(outcome.kind).toBe('fill');
    if (outcome.kind === 'fill') expect(outcome.draft).toBe('/models');
  });

  it('routes confirmation-gated commands to confirm once args exist', () => {
    expect(resolveSlashToken('git-commit', 'git-commit', false)).toEqual({
      kind: 'fill',
      draft: '/git-commit ',
      hint: 'Enter Choose',
    });
  });

  it('treats a lone slash as inert (never a model call)', () => {
    expect(resolveSlashToken('', undefined, false)).toEqual({ kind: 'none' });
  });

  it('reports unknown tokens without dispatching', () => {
    expect(resolveSlashToken('hepl', undefined, false)).toEqual({
      kind: 'unknown',
      token: 'hepl',
      suggestion: 'help',
    });
  });
});

describe('resolveDispatch (arguments present)', () => {
  it('fills the editor instead of dispatching empty for required args', () => {
    const spec = findCommand('rename')!;
    expect(resolveDispatch(spec, '  ')).toEqual({ kind: 'fill', draft: '/rename ' });
  });

  it('confirms git-commit with its message before any staging', () => {
    const spec = findCommand('git-commit')!;
    expect(resolveDispatch(spec, 'fix parser')).toEqual({
      kind: 'confirm',
      id: 'git-commit',
      args: 'fix parser',
    });
  });

  it('runs safe no-arg commands directly', () => {
    const spec = findCommand('status')!;
    expect(resolveDispatch(spec, '')).toEqual({ kind: 'run', id: 'status', args: '' });
  });
});

describe('enterHint', () => {
  it('names the next Enter action', () => {
    expect(enterHint({ kind: 'run', id: 'help' })).toBe('Enter Run');
    expect(enterHint({ kind: 'confirm', id: 'git-commit', args: 'x' })).toBe('Enter Review');
    expect(enterHint({ kind: 'fill', draft: '/redo', hint: 'Enter Fill' })).toBe('Enter Fill');
    expect(enterHint({ kind: 'none' })).toBe('Enter Choose');
  });
});
