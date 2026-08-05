export type InlineStyle = {
  color?: string;
  dimColor?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  backgroundColor?: string;
};

export type InlineToken = {
  text: string;
  props: InlineStyle;
};

import { type Tokens, marked } from 'marked';

export function renderMarkdown(text: string): InlineToken[][] {
  const lines: InlineToken[][] = [];
  const tokens = marked.lexer(text);
  for (const tok of tokens) {
    appendToken(tok, lines, '');
  }
  return lines;
}

function appendToken(tok: Tokens.Generic, lines: InlineToken[][], prefix: string): void {
  switch (tok.type) {
    case 'paragraph': {
      const para = tok as Tokens.Paragraph;
      const inline = inlineToTokens(para.tokens ?? [], prefix);
      lines.push(inline);
      break;
    }
    case 'heading': {
      const h = tok as Tokens.Heading;
      const inline = inlineToTokens(h.tokens ?? [], '');
      const style: InlineStyle =
        h.depth === 1
          ? { color: 'cyan', bold: true }
          : h.depth === 2
            ? { color: 'cyan', bold: true }
            : { color: 'blue', bold: true };
      const text = `${'#'.repeat(h.depth)} ${plainText(inline)}`;
      lines.push([{ text, props: style }]);
      break;
    }
    case 'code': {
      const c = tok as Tokens.Code;
      const codeLines = c.text.split('\n').map((l) => `  ${prefix}│ ${l}`);
      for (const l of codeLines) {
        lines.push([{ text: l, props: { color: 'gray' } }]);
      }
      lines.push([{ text: '', props: {} }]);
      break;
    }
    case 'blockquote': {
      const bq = tok as Tokens.Blockquote;
      for (const child of bq.tokens ?? []) {
        appendToken(child, lines, '> ');
      }
      break;
    }
    case 'list': {
      const list = tok as Tokens.List;
      let idx = 0;
      for (const item of list.items) {
        const bullet = list.ordered ? `${(idx + 1).toString()}.` : '\u2022';
        const text = item.text;
        const inline = inlineToTokens(item.tokens ?? []);
        const first = `${prefix}${bullet} ${plainText(inline)}`;
        lines.push([{ text: first, props: {} }]);
        for (let i = 1; i < text.split('\n').length; i++) {
          const line = text.split('\n')[i];
          if (line !== undefined) {
            lines.push([{ text: `${prefix}  ${line}`, props: { dimColor: true } }]);
          }
        }
        idx += 1;
      }
      break;
    }
    case 'space':
      lines.push([{ text: '', props: {} }]);
      break;
    case 'hr':
      lines.push([{ text: '─'.repeat(40), props: { color: 'gray' } }]);
      break;
    case 'table': {
      const t = tok as Tokens.Table;
      for (const row of t.rows) {
        const cells = row.map((cell) => plainText(inlineToTokens(cell.tokens ?? []))).join(' │ ');
        lines.push([{ text: cells, props: {} }]);
      }
      break;
    }
    default: {
      const raw =
        (tok as { text?: string; raw?: string }).text ?? (tok as { raw?: string }).raw ?? '';
      if (raw) lines.push([{ text: prefix + raw, props: {} }]);
    }
  }
}

function inlineToTokens(tokens: Tokens.Generic[], prefix = ''): InlineToken[] {
  const out: InlineToken[] = [];
  for (const tok of tokens) {
    collectInline(tok, out, prefix);
  }
  return out;
}

function collectInline(tok: Tokens.Generic, out: InlineToken[], prefix: string): void {
  switch (tok.type) {
    case 'text': {
      const t = tok as Tokens.Text;
      if (t.tokens && t.tokens.length > 0) {
        for (const child of t.tokens) collectInline(child, out, prefix);
      } else {
        out.push({ text: prefix + t.text, props: {} });
      }
      break;
    }
    case 'strong':
    case 'em': {
      const s = tok as Tokens.Strong | Tokens.Em;
      for (const child of s.tokens ?? []) {
        collectInline(child, out, prefix);
      }
      const style = tok.type === 'strong' ? { bold: true } : { italic: true };
      if (out.length > 0) {
        const last = out[out.length - 1]!;
        out[out.length - 1] = { text: last.text, props: { ...last.props, ...style } };
      }
      break;
    }
    case 'codespan': {
      const c = tok as Tokens.Codespan;
      out.push({ text: prefix + c.text, props: { color: 'magenta' } });
      break;
    }
    case 'link': {
      const l = tok as Tokens.Link;
      out.push({ text: prefix + l.text, props: { color: 'cyan', underline: true } });
      if (l.tokens && l.tokens.length > 0) {
        for (const child of l.tokens) collectInline(child, out, '');
      }
      break;
    }
    case 'br':
      out.push({ text: '\n', props: {} });
      break;
    case 'del': {
      const d = tok as Tokens.Del;
      for (const child of d.tokens ?? []) {
        collectInline(child, out, prefix);
      }
      break;
    }
    case 'image': {
      const img = tok as Tokens.Image;
      out.push({ text: `${prefix}[image: ${img.text}]`, props: { color: 'gray' } });
      break;
    }
    case 'escape': {
      const e = tok as Tokens.Escape;
      out.push({ text: prefix + e.text, props: {} });
      break;
    }
    default: {
      const raw =
        (tok as { text?: string; raw?: string }).text ?? (tok as { raw?: string }).raw ?? '';
      if (raw) out.push({ text: prefix + raw, props: {} });
    }
  }
}

function plainText(tokens: InlineToken[]): string {
  return tokens.map((t) => t.text).join('');
}

export function summarizeForDisplay(text: string, max = 280): string {
  if (text.length <= max) return text;
  return truncate(text, max);
}

import { truncate } from './format.js';
