import { describe, expect, it } from 'vitest';
import { blackboxDark, dracula, helionDark, nord, toCliTheme, tokyoNight } from '../src/theme.js';

const THEMES = [helionDark, blackboxDark, dracula, nord, tokyoNight];

describe('Ink palette (HELION_TUI §2/§3)', () => {
  it('every theme resolves ink colors to plain valid values without ANSI escapes', () => {
    for (const theme of THEMES) {
      const cli = toCliTheme(theme);
      for (const [token, value] of Object.entries(cli.ink)) {
        expect(value, `${theme.id}.${token}`).not.toContain('\u001b');
        expect(value.length).toBeGreaterThan(0);
        // Valid Ink/chalk color: a named ANSI color or hex.
        expect(
          /^(?:black|red|green|yellow|blue|magenta|cyan|white|gray|#[0-9a-f]{6})$/i.test(value),
          `${theme.id}.${token}=${value}`,
        ).toBe(true);
      }
    }
  });

  it('ink values mirror the theme token names', () => {
    const cli = toCliTheme(helionDark);
    expect(cli.ink.textPrimary).toBe(helionDark.colors.textPrimary);
    expect(cli.ink.accent).toBe(helionDark.colors.accent);
  });
});
