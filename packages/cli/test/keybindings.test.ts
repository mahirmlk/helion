import { describe, expect, it } from 'vitest';
import {
  ACTION_LABELS,
  createKeyBindingRegistry,
  keybindingsConfigPath,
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
