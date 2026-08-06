// Style model and ANSI encoding shared by every render backend.
//
// The engine keeps a normalized, serializable cell model (`Style` + text) so
// that both the Rust napi-rs addon and the TypeScript fallback produce the
// exact same ANSI byte stream for a given cell.

export type BasicColorName =
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'magenta'
  | 'cyan'
  | 'white'
  | 'brightBlack'
  | 'brightRed'
  | 'brightGreen'
  | 'brightYellow'
  | 'brightBlue'
  | 'brightMagenta'
  | 'brightCyan'
  | 'brightWhite';

export type RgbColor = { kind: 'rgb'; r: number; g: number; b: number };
export type IndexedColor = { kind: 'indexed'; n: number };
export type BasicColor = { kind: 'basic'; name: BasicColorName };

export type Color = RgbColor | IndexedColor | BasicColor;

export function rgb(r: number, g: number, b: number): Color {
  return { kind: 'rgb', r, g, b };
}

export function indexed(n: number): Color {
  return { kind: 'indexed', n };
}

export function basic(name: BasicColorName): Color {
  return { kind: 'basic', name };
}

export type Style = {
  fg?: Color;
  bg?: Color;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  reverse?: boolean;
  strike?: boolean;
};

export const EMPTY_STYLE: Style = {};

export function isStyleEmpty(s: Style): boolean {
  return (
    s.fg === undefined &&
    s.bg === undefined &&
    !s.bold &&
    !s.dim &&
    !s.italic &&
    !s.underline &&
    !s.reverse &&
    !s.strike
  );
}

const BASIC_FG: Record<BasicColorName, number> = {
  black: 30,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  brightBlack: 90,
  brightRed: 91,
  brightGreen: 92,
  brightYellow: 93,
  brightBlue: 94,
  brightMagenta: 95,
  brightCyan: 96,
  brightWhite: 97,
};

export function colorToSgrCode(color: Color, isBg: boolean): string {
  switch (color.kind) {
    case 'basic': {
      const code = BASIC_FG[color.name];
      return String(code + (isBg ? 10 : 0));
    }
    case 'indexed':
      return `${isBg ? 48 : 38};5;${color.n}`;
    case 'rgb':
      return `${isBg ? 48 : 38};2;${color.r};${color.g};${color.b}`;
  }
}

/** Encode a Style into SGR parameter list (without the trailing `m`). */
export function styleToSgrParams(s: Style): number[] {
  const parts: number[] = [];
  if (s.fg) {
    for (const seg of colorToSgrCode(s.fg, false).split(';')) parts.push(Number(seg));
  }
  if (s.bg) {
    for (const seg of colorToSgrCode(s.bg, true).split(';')) parts.push(Number(seg));
  }
  if (s.bold) parts.push(1);
  if (s.dim) parts.push(2);
  if (s.italic) parts.push(3);
  if (s.underline) parts.push(4);
  if (s.reverse) parts.push(7);
  if (s.strike) parts.push(9);
  return parts;
}

/** Encode a Style into a full SGR sequence, or '' for the empty style. */
export function styleToSgr(s: Style): string {
  const params = styleToSgrParams(s);
  return params.length === 0 ? '' : `\u001b[${params.join(';')}m`;
}

export const SGR_RESET = '\u001b[0m';

/** A stable, order-independent key for hashing/style comparison. */
export function styleKey(s: Style): string {
  const parts: string[] = [];
  if (s.fg) {
    if (s.fg.kind === 'basic') parts.push(`fg:${s.fg.name}`);
    else if (s.fg.kind === 'indexed') parts.push(`fg:${s.fg.n}`);
    else parts.push(`fg:${s.fg.r},${s.fg.g},${s.fg.b}`);
  }
  if (s.bg) {
    if (s.bg.kind === 'basic') parts.push(`bg:${s.bg.name}`);
    else if (s.bg.kind === 'indexed') parts.push(`bg:${s.bg.n}`);
    else parts.push(`bg:${s.bg.r},${s.bg.g},${s.bg.b}`);
  }
  if (s.bold) parts.push('bold');
  if (s.dim) parts.push('dim');
  if (s.italic) parts.push('italic');
  if (s.underline) parts.push('underline');
  if (s.reverse) parts.push('reverse');
  if (s.strike) parts.push('strike');
  return parts.join('|');
}
