// Terminal capability detection. The engine adapts rendering (truecolor,
// hyperlinks, kitty keyboard, unicode) to the host terminal instead of
// assuming a baseline, so narrow emulators get degraded safely.

export type TerminalKind =
  | 'windows-terminal'
  | 'ghostty'
  | 'warp'
  | 'iterm2'
  | 'kitty'
  | 'wezterm'
  | 'alacritty'
  | 'vscode'
  | 'unknown';

export type TerminalCapabilities = {
  truecolor: boolean;
  hyperlinks: boolean;
  kittyKeyboard: boolean;
  unicode: boolean;
  mouse: boolean;
};

export type TerminalInfo = {
  kind: TerminalKind;
  name: string;
  capabilities: TerminalCapabilities;
};

export function detectTerminal(
  env: Readonly<Record<string, string | undefined>>,
): TerminalInfo {
  const program = env.TERM_PROGRAM ?? '';
  const term = env.TERM ?? '';
  const colorterm = env.COLORTERM ?? '';
  const kitty = env.KITTY_WINDOW_ID !== undefined;
  const wez = env.WEZTERM_PROGRAM !== undefined;
  const vscode = env.TERM_PROGRAM === 'vscode';
  const wsl = env.WSL_DISTRO_NAME !== undefined;

  let kind: TerminalKind = 'unknown';
  if (program === 'ghostty') kind = 'ghostty';
  else if (program === 'WarpTerminal') kind = 'warp';
  else if (program === 'iTerm.app') kind = 'iterm2';
  else if (program === 'WezTerm' || wez) kind = 'wezterm';
  else if (vscode) kind = 'vscode';
  else if (kitty) kind = 'kitty';
  else if (env.WT_SESSION !== undefined) kind = 'windows-terminal';
  else if (term.includes('alacritty')) kind = 'alacritty';

  const truecolor = colorterm === 'truecolor' || colorterm === '24bit' || kind !== 'unknown';
  const hyperlinks = kind !== 'unknown';
  const kittyKeyboard = kind === 'kitty';
  const unicode = !env.LC_ALL?.includes('C') && !env.LANG?.includes('C');
  const mouse = kind !== 'unknown' && !wsl;

  const name = program || term || 'unknown';

  return {
    kind,
    name,
    capabilities: { truecolor, hyperlinks, kittyKeyboard, unicode, mouse },
  };
}