/**
 * Terminal lion mark: a 26x13 foreground-only half-block mask derived
 * from the Helion transparent brand artwork (Helion-Transparent.png).
 * Each half-block maps two vertical pixels to one terminal cell. Static
 * strings only — startup never decodes images or reads assets from disk.
 */
export const LION_WIDTH = 26;
export const LION_HEIGHT = 13;

export const lionRows: readonly string[] = [
  '         ▄████▄▄',
  '        █▀  ▄▄█████▄▄',
  '    ▄▄███▄████████  ▀██▄▄',
  '  ▄██████████▀█████████▀',
  ' ██████████▀ ▄███████████',
  '█████████▀ ▄█████████████',
  '███████▀ ▄███████▀▀▀▀▀▀▀',
  '██████▀ ▄██████▀',
  ' █████  ██████',
  '  ▀███  █████',
  '    ▀▀▄ ▀███▀',
  '          ▀█',
  '            ▀',
].map((row) => row.padEnd(LION_WIDTH, ' '));

/** Pale-gold to copper ramp (known dark truecolor profiles only). */
export const lionTints: readonly string[] = [
  '#FFE2AD',
  '#FFDB9D',
  '#FFD18E',
  '#FFC584',
  '#FFBA7A',
  '#FFAE70',
  '#FFA46A',
  '#FF9866',
  '#FA8E61',
  '#F5835D',
  '#EF7859',
  '#E97056',
  '#E56953',
];

/** Truecolor terminals can render the ramp; anything else gets one color. */
export function supportsTruecolor(env: Readonly<Record<string, string | undefined>>): boolean {
  const colorTerm = env.COLORTERM ?? '';
  return colorTerm.includes('truecolor') || colorTerm.includes('24bit');
}
