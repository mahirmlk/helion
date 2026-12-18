import pc from 'picocolors';
import type { HelionTheme, ThemeColorName } from './types.js';

const PC_MAP: Record<ThemeColorName, (s: string) => string> = {
  black: pc.black,
  red: pc.red,
  green: pc.green,
  yellow: pc.yellow,
  blue: pc.blue,
  magenta: pc.magenta,
  cyan: pc.cyan,
  white: pc.white,
  gray: pc.gray,
};

/**
 * Valid Ink color values (ANSI color names or hex) per semantic token.
 * Ink components must pass these to `color`/`backgroundColor` — never a
 * picocolors-formatted string such as `theme.textPrimary('')`, which is an
 * ANSI escape sequence, not a color (HELION_TUI.md §2/§3).
 */
export type InkPalette = {
  brand: string;
  user: string;
  assistant: string;
  tool: string;
  read: string;
  write: string;
  shell: string;
  network: string;
  error: string;
  success: string;
  warn: string;
  dim: string;
  accent: string;
  accentSecondary: string;
  border: string;
  panelBg: string;
  panelBorder: string;
  panelHighlight: string;
  footerBg: string;
  footerFg: string;
  footerAccent: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
};

export type CliTheme = {
  brand: (s: string) => string;
  user: (s: string) => string;
  assistant: (s: string) => string;
  tool: (s: string) => string;
  read: (s: string) => string;
  write: (s: string) => string;
  shell: (s: string) => string;
  network: (s: string) => string;
  error: (s: string) => string;
  success: (s: string) => string;
  warn: (s: string) => string;
  dim: (s: string) => string;
  bold: (s: string) => string;
  inverse: (s: string) => string;
  accent: (s: string) => string;
  accentSecondary: (s: string) => string;
  border: (s: string) => string;
  panelBg: (s: string) => string;
  panelBorder: (s: string) => string;
  panelHighlight: (s: string) => string;
  footerBg: (s: string) => string;
  footerFg: (s: string) => string;
  footerAccent: (s: string) => string;
  textPrimary: (s: string) => string;
  textSecondary: (s: string) => string;
  textMuted: (s: string) => string;
  /** Raw Ink colors per token (see InkPalette). Resolved once per theme. */
  ink: InkPalette;
  userTag: string;
  assistantTag: string;
  toolTag: string;
  modelTag: string;
  spinners: readonly string[];
};

export function toCliTheme(theme: HelionTheme): CliTheme {
  const c = theme.colors;
  return {
    brand: PC_MAP[c.brand],
    user: PC_MAP[c.user],
    assistant: PC_MAP[c.assistant],
    tool: PC_MAP[c.tool],
    read: PC_MAP[c.read],
    write: PC_MAP[c.write],
    shell: PC_MAP[c.shell],
    network: PC_MAP[c.network],
    error: PC_MAP[c.error],
    success: PC_MAP[c.success],
    warn: PC_MAP[c.warn],
    dim: PC_MAP[c.dim],
    bold: pc.bold,
    inverse: pc.inverse,
    accent: PC_MAP[c.accent],
    accentSecondary: PC_MAP[c.accentSecondary],
    border: PC_MAP[c.border],
    panelBg: PC_MAP[c.panelBg],
    panelBorder: PC_MAP[c.panelBorder],
    panelHighlight: PC_MAP[c.panelHighlight],
    footerBg: PC_MAP[c.footerBg],
    footerFg: PC_MAP[c.footerFg],
    footerAccent: PC_MAP[c.footerAccent],
    textPrimary: PC_MAP[c.textPrimary],
    textSecondary: PC_MAP[c.textSecondary],
    textMuted: PC_MAP[c.textMuted],
    ink: {
      brand: c.brand,
      user: c.user,
      assistant: c.assistant,
      tool: c.tool,
      read: c.read,
      write: c.write,
      shell: c.shell,
      network: c.network,
      error: c.error,
      success: c.success,
      warn: c.warn,
      dim: c.dim,
      accent: c.accent,
      accentSecondary: c.accentSecondary,
      border: c.border,
      panelBg: c.panelBg,
      panelBorder: c.panelBorder,
      panelHighlight: c.panelHighlight,
      footerBg: c.footerBg,
      footerFg: c.footerFg,
      footerAccent: c.footerAccent,
      textPrimary: c.textPrimary,
      textSecondary: c.textSecondary,
      textMuted: c.textMuted,
    },
    userTag: theme.tags.userTag,
    assistantTag: theme.tags.assistantTag,
    toolTag: theme.tags.toolTag,
    modelTag: theme.tags.modelTag,
    spinners: theme.spinners,
  };
}
