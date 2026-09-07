export type InlineStyle = {
  color?: string;
  dimColor?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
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
      const inline = inlineToTokens(para.tokens ?? []);
      lines.push(applyPrefix(inline, prefix));
      break;
    }
    case 'heading': {
      const h = tok as Tokens.Heading;
      const inline = inlineToTokens(h.tokens ?? []);
      const style: InlineStyle =
        h.depth === 1
          ? { color: 'cyan', bold: true }
          : h.depth === 2
            ? { color: 'cyan', bold: true }
            : { color: 'blue', bold: true };
      const text = `${'#'.repeat(h.depth)} ${plainText(inline)}`;
      lines.push(applyPrefix([{ text, props: style }], prefix));
      break;
    }
    case 'code': {
      const c = tok as Tokens.Code;
      const codeLines = c.text.split('\n').map((l) => `  ${prefix}\u2502 ${l}`);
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
      appendList(tok as Tokens.List, lines, prefix, 0);
      break;
    }
    case 'space':
      lines.push([{ text: '', props: {} }]);
      break;
    case 'hr':
      lines.push([{ text: '\u2500'.repeat(40), props: { color: 'gray' } }]);
      break;
    case 'table': {
      appendTable(tok as Tokens.Table, lines);
      break;
    }
    default: {
      const raw =
        (tok as { text?: string; raw?: string }).text ?? (tok as { raw?: string }).raw ?? '';
      if (raw) lines.push([{ text: prefix + raw, props: {} }]);
    }
  }
}

function applyPrefix(tokens: InlineToken[], prefix: string): InlineToken[] {
  if (prefix.length === 0) return tokens;
  if (tokens.length === 0) return [{ text: prefix, props: {} }];
  const [first, ...rest] = tokens;
  return [{ text: prefix + first!.text, props: first!.props }, ...rest];
}

function taskMarker(item: Tokens.ListItem): string {
  if (item.task) return item.checked ? '\u2611 ' : '\u2610 ';
  const m = /^\[( |x|X)\] /.exec(item.text);
  if (!m) return '';
  return m[0] === '[ ] ' ? '\u2610 ' : '\u2611 ';
}

function appendList(
  list: Tokens.List,
  lines: InlineToken[][],
  prefix: string,
  depth: number,
): void {
  let idx = 0;
  for (const item of list.items) {
    appendListItem(list, item, idx, lines, prefix, depth);
    idx += 1;
  }
}

function appendListItem(
  list: Tokens.List,
  item: Tokens.ListItem,
  idx: number,
  lines: InlineToken[][],
  prefix: string,
  depth: number,
): void {
  const indentStr = `${prefix}${'  '.repeat(depth)}`;
  const bullet = list.ordered ? `${idx + 1}.` : '\u2022';
  const marker = taskMarker(item);
  const inlineTokens = (item.tokens ?? []).filter((t) => t.type !== 'list');
  const fullText = plainText(inlineToTokens(inlineTokens));
  const firstLineEnd = fullText.indexOf('\n');
  const head = firstLineEnd === -1 ? fullText : fullText.slice(0, firstLineEnd);
  lines.push(applyPrefix([{ text: `${bullet} ${marker}${head}`, props: {} }], indentStr));
  if (firstLineEnd !== -1) {
    const rest = fullText.slice(firstLineEnd + 1);
    for (const line of rest.split('\n')) {
      lines.push([{ text: `${indentStr}  ${line}`, props: { dimColor: true } }]);
    }
  }
  for (const child of item.tokens ?? []) {
    if (child.type === 'list') {
      appendList(child as Tokens.List, lines, prefix, depth + 1);
    }
  }
}

function appendTable(t: Tokens.Table, lines: InlineToken[][]): void {
  const header = t.header.map((cell) => plainText(inlineToTokens(cell.tokens ?? [])));
  const body = t.rows.map((row) => row.map((cell) => plainText(inlineToTokens(cell.tokens ?? []))));
  const widths: number[] = [];
  for (const row of [header, ...body]) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, cell.length);
    });
  }
  const pad = (row: string[]): string =>
    row.map((cell, i) => cell.padEnd(widths[i] ?? 0, ' ')).join(' \u2502 ');
  lines.push([{ text: pad(header), props: {} }]);
  // Padding uses UTF-16 length, so wide (CJK) characters may misalign.
  lines.push([
    {
      text: widths.map((w) => '\u2500'.repeat(w)).join('\u2500\u253C\u2500'),
      props: { color: 'gray' },
    },
  ]);
  for (const row of body) {
    lines.push([{ text: pad(row), props: {} }]);
  }
}

function inlineToTokens(tokens: Tokens.Generic[]): InlineToken[] {
  const out: InlineToken[] = [];
  for (const tok of tokens) {
    collectInline(tok, out);
  }
  return out;
}

function collectInline(tok: Tokens.Generic, out: InlineToken[]): void {
  switch (tok.type) {
    case 'text': {
      const t = tok as Tokens.Text;
      if (t.tokens && t.tokens.length > 0) {
        for (const child of t.tokens) collectInline(child, out);
      } else {
        out.push({ text: t.text, props: {} });
      }
      break;
    }
    case 'strong':
    case 'em': {
      const s = tok as Tokens.Strong | Tokens.Em;
      const style: InlineStyle = tok.type === 'strong' ? { bold: true } : { italic: true };
      const start = out.length;
      for (const child of s.tokens ?? []) {
        collectInline(child, out);
      }
      for (let i = start; i < out.length; i++) {
        const t = out[i]!;
        out[i] = { text: t.text, props: { ...t.props, ...style } };
      }
      break;
    }
    case 'codespan': {
      const c = tok as Tokens.Codespan;
      out.push({ text: c.text, props: { color: 'magenta' } });
      break;
    }
    case 'link': {
      const l = tok as Tokens.Link;
      const start = out.length;
      if (l.tokens && l.tokens.length > 0) {
        for (const child of l.tokens) collectInline(child, out);
      } else {
        out.push({ text: l.text, props: {} });
      }
      for (let i = start; i < out.length; i++) {
        const t = out[i]!;
        out[i] = {
          text: t.text,
          props: { ...t.props, color: t.props.color ?? 'cyan', underline: true },
        };
      }
      out.push({ text: ' (', props: { dimColor: true } });
      out.push({ text: l.href, props: { dimColor: true } });
      out.push({ text: ')', props: { dimColor: true } });
      break;
    }
    case 'br':
      out.push({ text: '\n', props: {} });
      break;
    case 'del': {
      const d = tok as Tokens.Del;
      const start = out.length;
      for (const child of d.tokens ?? []) {
        collectInline(child, out);
      }
      for (let i = start; i < out.length; i++) {
        const t = out[i]!;
        out[i] = { text: t.text, props: { ...t.props, strikethrough: true, dimColor: true } };
      }
      break;
    }
    case 'image': {
      const img = tok as Tokens.Image;
      out.push({ text: `[image: ${img.text}]`, props: { color: 'gray' } });
      break;
    }
    case 'escape': {
      const e = tok as Tokens.Escape;
      out.push({ text: e.text, props: {} });
      break;
    }
    default: {
      const raw =
        (tok as { text?: string; raw?: string }).text ?? (tok as { raw?: string }).raw ?? '';
      if (raw) out.push({ text: raw, props: {} });
    }
  }
}

function plainText(tokens: InlineToken[]): string {
  return tokens.map((t) => t.text).join('');
}

export function summarizeForDisplay(text: string, max = 280): string {
  if (Array.from(text).length <= max) return text;
  return truncate(text, max);
}

import { truncate } from './format.js';
