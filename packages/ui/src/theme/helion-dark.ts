import type { HelionTheme } from './types.js';

// Helion's default identity: 95% grayscale, 5% electric cyan accent.
// Everything reads as monochrome hierarchy (whitespace + weight + gray levels);
// color is reserved for the focused prompt, the running agent, and links.
export const helionDark: HelionTheme = {
  id: 'helion-dark',
  name: 'Helion Dark',
  colors: {
    brand: 'cyan',
    user: 'white',
    assistant: 'white',
    tool: 'gray',
    read: 'white',
    write: 'white',
    shell: 'gray',
    network: 'cyan',
    error: 'red',
    success: 'green',
    warn: 'yellow',
    dim: 'gray',
    accent: 'cyan',
    accentSecondary: 'white',
    border: 'gray',
    panelBg: 'black',
    panelBorder: 'gray',
    panelHighlight: 'cyan',
    footerBg: 'black',
    footerFg: 'gray',
    footerAccent: 'cyan',
    textPrimary: 'white',
    textSecondary: 'gray',
    textMuted: 'gray',
  },
  tags: {
    userTag: '\u276F',
    assistantTag: '\u2727',
    toolTag: '\u2699',
    modelTag: '\u25C6',
  },
  spinners: ['\u280B', '\u2819', '\u2838', '\u2834', '\u2826', '\u2827', '\u2807', '\u280F'],
};
