import { describe, expect, it } from 'vitest';
import { detectTerminal } from '../src/render/terminal.js';

describe('detectTerminal', () => {
  it('detects kitty with truecolor and kitty keyboard', () => {
    const info = detectTerminal({
      TERM_PROGRAM: 'kitty',
      KITTY_WINDOW_ID: '1',
      COLORTERM: 'truecolor',
    });
    expect(info.kind).toBe('kitty');
    expect(info.capabilities.truecolor).toBe(true);
    expect(info.capabilities.kittyKeyboard).toBe(true);
  });

  it('detects Windows Terminal via WT_SESSION', () => {
    const info = detectTerminal({ WT_SESSION: 'abc', COLORTERM: 'truecolor' });
    expect(info.kind).toBe('windows-terminal');
  });

  it('detects VS Code terminal', () => {
    const info = detectTerminal({ TERM_PROGRAM: 'vscode' });
    expect(info.kind).toBe('vscode');
  });

  it('unknown terminals get conservative capabilities', () => {
    const info = detectTerminal({ TERM: 'xterm' });
    expect(info.kind).toBe('unknown');
  });
});
