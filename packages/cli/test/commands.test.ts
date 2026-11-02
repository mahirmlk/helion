import { describe, expect, it } from 'vitest';
import {
  COMMANDS,
  autocomplete,
  findCommand,
  helpText,
  parseCommand,
} from '../src/commands/slash.js';

describe('parseCommand', () => {
  it('returns null for plain messages', () => {
    expect(parseCommand('hello world')).toBeNull();
  });

  it('returns null for empty lines', () => {
    expect(parseCommand('')).toBeNull();
    expect(parseCommand('   ')).toBeNull();
  });

  it('parses /help with no args', () => {
    expect(parseCommand('/help')).toEqual({ name: 'help', args: '' });
  });

  it('parses /model with args', () => {
    expect(parseCommand('/model claude-3-5-sonnet')).toEqual({
      name: 'model',
      args: 'claude-3-5-sonnet',
    });
  });

  it('lowercases command name', () => {
    expect(parseCommand('/HELP')).toEqual({ name: 'help', args: '' });
  });

  it('parses /quit alias', () => {
    expect(parseCommand('/q')).toEqual({ name: 'q', args: '' });
  });

  it('handles leading/trailing whitespace', () => {
    expect(parseCommand('   /help   ')).toEqual({ name: 'help', args: '' });
  });
});

describe('findCommand', () => {
  it('finds a command by name', () => {
    expect(findCommand('help')?.name).toBe('help');
  });

  it('finds a command by alias', () => {
    expect(findCommand('q')?.name).toBe('exit');
  });

  it('returns undefined for unknown command', () => {
    expect(findCommand('nope')).toBeUndefined();
  });
});

describe('autocomplete', () => {
  it('completes single matches', () => {
    expect(autocomplete('/he')).toBe('/help ');
  });

  it('completes aliases', () => {
    expect(autocomplete('/q')).toBe('/exit ');
  });

  it('returns null on no match', () => {
    expect(autocomplete('/zzz')).toBeNull();
  });

  it('returns null on multiple matches (ambiguous)', () => {
    expect(autocomplete('/m')).toBeNull();
  });

  it('returns null for non-slash input', () => {
    expect(autocomplete('hello')).toBeNull();
  });

  it('does not autocomplete after the command name', () => {
    expect(autocomplete('/help extra')).toBeNull();
  });
});

describe('COMMANDS registry', () => {
  it('has all 14 commands', () => {
    const expected = [
      'help',
      'model',
      'compact',
      'clear',
      'resume',
      'sessions',
      'usage',
      'cost',
      'exit',
      'mcp',
      'doctor',
      'undo',
      'diff',
      'theme',
    ];
    for (const name of expected) {
      expect(
        COMMANDS.find((c) => c.name === name),
        `expected command ${name}`,
      ).toBeDefined();
    }
  });

  it('all command names are unique', () => {
    const seen = new Set<string>();
    for (const c of COMMANDS) {
      expect(seen.has(c.name), `duplicate name: ${c.name}`).toBe(false);
      seen.add(c.name);
    }
  });

  it('helpText contains every command', () => {
    const text = helpText();
    for (const c of COMMANDS) {
      expect(text, `helpText missing /${c.name}`).toContain(`/${c.name}`);
    }
  });
});

describe('TUI utility commands', () => {
  it('registers /copy and /export', () => {
    expect(COMMANDS.find((c) => c.name === 'copy')).toBeDefined();
    expect(COMMANDS.find((c) => c.name === 'export')).toBeDefined();
  });
});
