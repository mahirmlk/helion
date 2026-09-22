import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTION_LABELS,
  createKeyBindingRegistry,
  keybindingsConfigPath,
  loadKeyBindings,
} from '../src/lib/keybinding-registry.js';

describe('keybinding registry', () => {
  it('resolves Ctrl+P to commandPalette', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('p', { ctrl: true, meta: false })).toBe('commandPalette');
  });

  it('resolves Ctrl+B to toggleSessions', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('b', { ctrl: true, meta: false })).toBe('toggleSessions');
  });

  it('resolves Ctrl+L to cycleAutonomy', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('l', { ctrl: true, meta: false })).toBe('cycleAutonomy');
  });

  it('resolves Ctrl+C to interrupt', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('c', { ctrl: true, meta: false })).toBe('interrupt');
  });

  it('resolves Ctrl+O to switchModel (Ctrl+M is Enter on terminals)', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('o', { ctrl: true, meta: false })).toBe('switchModel');
    expect(reg.resolve('m', { ctrl: true, meta: false })).toBeNull();
  });

  it('returns null for unmatched input', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('x', { ctrl: false, meta: false })).toBeNull();
  });

  it('returns null for modifier without matching key', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('x', { ctrl: true, meta: false })).toBeNull();
  });

  it('override replaces a binding', () => {
    const reg = createKeyBindingRegistry();
    reg.override('commandPalette', 'x', 'ctrl');
    expect(reg.resolve('x', { ctrl: true, meta: false })).toBe('commandPalette');
    expect(reg.resolve('p', { ctrl: true, meta: false })).toBeNull();
  });

  it('reset clears overrides', () => {
    const reg = createKeyBindingRegistry();
    reg.override('commandPalette', 'x', 'ctrl');
    reg.reset();
    expect(reg.resolve('p', { ctrl: true, meta: false })).toBe('commandPalette');
  });

  it('exports overrides', () => {
    const reg = createKeyBindingRegistry();
    reg.override('commandPalette', 'x', 'ctrl');
    expect(reg.export()).toEqual({ commandPalette: 'ctrl+x' });
  });

  it('bindings() returns all default bindings', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.bindings().length).toBeGreaterThan(0);
  });

  it('ACTION_LABELS has labels for all default actions', () => {
    const reg = createKeyBindingRegistry();
    for (const b of reg.bindings()) {
      expect(ACTION_LABELS[b.action]).toBeDefined();
    }
  });

  it('config path ends with keybindings.json', () => {
    expect(keybindingsConfigPath()).toMatch(/keybindings\.json$/);
  });
});

describe('keybinding resolve normalization', () => {
  it('bare Tab does not resolve the Shift+Tab cycleMode binding', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('', { tab: true })).toBeNull();
  });

  it('Shift+Tab resolves cycleMode', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('', { tab: true, shift: true })).toBe('cycleMode');
  });

  it('bare escape resolves nothing by default (no default escape binding)', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('', { escape: true })).toBeNull();
  });

  it('escape with Ink meta quirk resolves an escape binding, not meta chords', () => {
    const reg = createKeyBindingRegistry();
    reg.override('exit', 'escape');
    expect(reg.resolve('', { escape: true, meta: true })).toBe('exit');
    expect(reg.resolve('', { escape: true, meta: true, downArrow: true })).toBe('exit');
    expect(reg.resolve('', { meta: true, downArrow: true })).toBe('scrollMessageDown');
  });

  it('meta+left/right resolve session navigation', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('', { meta: true, leftArrow: true })).toBe('previousSession');
    expect(reg.resolve('', { meta: true, rightArrow: true })).toBe('nextSession');
  });

  it('bare up/down do not resolve meta scroll bindings', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('', { upArrow: true })).toBeNull();
    expect(reg.resolve('', { downArrow: true })).toBeNull();
  });

  it('pageUp/pageDown/home/end flags resolve scroll actions', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('', { pageUp: true })).toBe('scrollPageUp');
    expect(reg.resolve('', { pageDown: true })).toBe('scrollPageDown');
    expect(reg.resolve('', { home: true })).toBe('scrollToTop');
    expect(reg.resolve('', { end: true })).toBe('scrollToBottom');
  });

  it('Ctrl+C interrupt resolves with minimal key flags', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('c', { ctrl: true })).toBe('interrupt');
    expect(reg.resolve('c', { ctrl: true, meta: false, shift: false })).toBe('interrupt');
  });

  it('warns once per chord on collision, even after repeated overrides', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const reg = createKeyBindingRegistry();
      reg.override('commandPalette', 'k', 'ctrl');
      expect(warn).toHaveBeenCalledTimes(1);
      const message = String(warn.mock.calls[0]?.[0]);
      expect(message).toContain('Ctrl+K');
      expect(message).toContain('commandPalette');
      expect(message).toContain('globalSearch');
      reg.override('commandPalette', 'k', 'ctrl');
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('invalidates cached bindings after overrides', () => {
    const reg = createKeyBindingRegistry();
    expect(reg.resolve('', { tab: true, shift: true })).toBe('cycleMode');
    reg.override('cycleMode', 'y', 'meta');
    expect(reg.resolve('', { tab: true, shift: true })).toBeNull();
    expect(reg.resolve('y', { meta: true })).toBe('cycleMode');
    reg.override('cycleMode', 'j', 'ctrl');
    expect(reg.resolve('y', { meta: true })).toBeNull();
    expect(reg.resolve('j', { ctrl: true })).toBe('cycleMode');
  });

  it('parses multi-segment modifiers ("ctrl+shift") into a combined chord', () => {
    const reg = createKeyBindingRegistry();
    reg.override('cycleMode', 't', 'ctrl+shift');
    expect(reg.bindings().find((b) => b.action === 'cycleMode')).toEqual({
      key: 't',
      modifier: 'ctrl+shift',
      action: 'cycleMode',
    });
    expect(reg.resolve('t', { ctrl: true, shift: true })).toBe('cycleMode');
    // Ctrl+T without shift is the default toggleContext binding, not cycleMode.
    expect(reg.resolve('t', { ctrl: true })).toBe('toggleContext');
  });
});

describe('loadKeyBindings', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-keybindings-'));
    process.env.HELION_CONFIG_DIR = tmp;
  });

  afterEach(() => {
    process.env.HELION_CONFIG_DIR = undefined;
  });

  it('warns on unknown actions and applies known ones', async () => {
    await fsp.writeFile(
      path.join(tmp, 'keybindings.json'),
      JSON.stringify({ exit: 'ctrl+q', noSuchAction: 'ctrl+y' }),
    );
    const reg = createKeyBindingRegistry();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await loadKeyBindings(reg);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('noSuchAction');
    } finally {
      warn.mockRestore();
    }
    expect(reg.resolve('q', { ctrl: true })).toBe('exit');
    expect(reg.resolve('d', { ctrl: true })).toBeNull();
    expect(reg.resolve('y', { ctrl: true })).toBeNull();
  });

  it('resolves ctrl+shift+n from config as written', async () => {
    await fsp.writeFile(
      path.join(tmp, 'keybindings.json'),
      JSON.stringify({ newSession: 'ctrl+shift+n' }),
    );
    const reg = createKeyBindingRegistry();
    await loadKeyBindings(reg);
    expect(reg.resolve('n', { ctrl: true, shift: true })).toBe('newSession');
    // Ctrl+N without shift is the default cycleModel binding, not newSession.
    expect(reg.resolve('n', { ctrl: true })).toBe('cycleModel');
  });
});
