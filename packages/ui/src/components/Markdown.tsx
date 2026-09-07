import type { CSSProperties } from 'react';
import { type InlineStyle, type InlineToken, renderMarkdown } from '../render/markdown.js';

export type MarkdownProps = {
  text: string;
  streaming?: boolean;
  maxLines?: number;
};

const COLOR_MAP: Record<string, string> = {
  red: '#ef4444',
  green: '#22c55e',
  yellow: '#eab308',
  blue: '#3b82f6',
  magenta: '#a855f7',
  cyan: '#06b6d4',
  gray: '#6b7280',
  white: '#f3f4f6',
};

function styleFromProps(p: InlineStyle): CSSProperties {
  const s: CSSProperties = {};
  if (p.color) {
    const c = COLOR_MAP[p.color] ?? p.color;
    s.color = c;
  }
  if (p.backgroundColor) s.backgroundColor = p.backgroundColor;
  if (p.bold) s.fontWeight = 600;
  if (p.italic) s.fontStyle = 'italic';
  if (p.underline && p.strikethrough) s.textDecoration = 'underline line-through';
  else if (p.underline) s.textDecoration = 'underline';
  else if (p.strikethrough) s.textDecoration = 'line-through';
  if (p.dimColor) s.opacity = 0.6;
  return s;
}

function Line({ tokens }: { tokens: InlineToken[] }): React.ReactElement {
  return (
    <span>
      {tokens.map((tok, i) => (
        <span key={`t-${i}-${tok.text.length}`} style={styleFromProps(tok.props)}>
          {tok.text}
        </span>
      ))}
    </span>
  );
}

export function Markdown({ text, streaming, maxLines }: MarkdownProps): React.ReactElement {
  const lines = renderMarkdown(text);
  const truncated = typeof maxLines === 'number' && lines.length > maxLines;
  const visible = truncated ? lines.slice(0, maxLines) : lines;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0, lineHeight: 1.45 }}>
      {visible.map((line, i) => (
        <Line key={`l-${i}-${line.length}`} tokens={line} />
      ))}
      {streaming ? <span style={{ color: COLOR_MAP.gray }}>…</span> : null}
      {truncated ? (
        <span style={{ color: COLOR_MAP.gray, opacity: 0.7 }}>
          … ({(lines.length - (maxLines ?? 0)).toString()} more lines hidden)
        </span>
      ) : null}
    </div>
  );
}
