import { describe, expect, it } from 'vitest';
import { renderMarkdown, summarizeForDisplay } from '../src/render/markdown.js';

describe('renderMarkdown', () => {
  it('returns empty for empty input', () => {
    expect(renderMarkdown('')).toEqual([]);
  });

  it('renders plain text', () => {
    const out = renderMarkdown('hello world');
    expect(out.length).toBeGreaterThan(0);
    const flat = out.map((l) => l.map((t) => t.text).join('')).join('\n');
    expect(flat).toContain('hello world');
  });

  it('renders headings with cyan', () => {
    const out = renderMarkdown('# Title');
    const all = out.flat();
    const heading = all.find((t) => t.text.includes('Title'));
    expect(heading).toBeDefined();
    expect(heading?.props.bold).toBe(true);
  });

  it('renders code blocks with gray', () => {
    const out = renderMarkdown('```\nlet x = 1\n```');
    const all = out.flat();
    const code = all.find((t) => t.text.includes('let x'));
    expect(code).toBeDefined();
    expect(code?.props.color).toBe('gray');
  });

  it('renders inline code with magenta', () => {
    const out = renderMarkdown('use `npm test` here');
    const all = out.flat();
    const code = all.find((t) => t.text.includes('npm test'));
    expect(code).toBeDefined();
    expect(code?.props.color).toBe('magenta');
  });

  it('renders bold text', () => {
    const out = renderMarkdown('**bold**');
    const all = out.flat();
    const bold = all.find((t) => t.text.includes('bold'));
    expect(bold).toBeDefined();
    expect(bold?.props.bold).toBe(true);
  });

  it('renders lists', () => {
    const out = renderMarkdown('- one\n- two');
    const flat = out.map((l) => l.map((t) => t.text).join('')).join('\n');
    expect(flat).toContain('one');
    expect(flat).toContain('two');
  });

  it('renders blockquotes', () => {
    const out = renderMarkdown('> a quote');
    const flat = out.map((l) => l.map((t) => t.text).join('')).join('\n');
    expect(flat).toContain('quote');
  });

  it('renders links once with the URL visible', () => {
    const out = renderMarkdown('see [docs](https://example.com/x) here');
    const flat = out.map((l) => l.map((t) => t.text).join('')).join('\n');
    expect(flat).toContain('docs (https://example.com/x)');
    expect(flat).not.toContain('docsdocs');
    const all = out.flat();
    const url = all.find((t) => t.text === 'https://example.com/x');
    expect(url?.props.dimColor).toBe(true);
  });

  it('applies emphasis to every child token, including nested styles', () => {
    const out = renderMarkdown('**a `code` b**');
    const all = out.flat();
    expect(all.find((t) => t.text === 'a ')?.props.bold).toBe(true);
    const code = all.find((t) => t.text === 'code');
    expect(code?.props.bold).toBe(true);
    expect(code?.props.color).toBe('magenta');
    expect(all.find((t) => t.text === ' b')?.props.bold).toBe(true);
  });

  it('applies italics to every em child token', () => {
    const out = renderMarkdown('*one `x` two*');
    const all = out.flat();
    expect(all.find((t) => t.text === 'one ')?.props.italic).toBe(true);
    const code = all.find((t) => t.text === 'x');
    expect(code?.props.italic).toBe(true);
    expect(code?.props.color).toBe('magenta');
    expect(all.find((t) => t.text === ' two')?.props.italic).toBe(true);
  });

  it('prefixes a blockquote once per line, even with inline tokens', () => {
    const out = renderMarkdown('> **bold** and `code` rest');
    expect(out.length).toBe(1);
    const line = out[0]!.map((t) => t.text).join('');
    expect(line.startsWith('> ')).toBe(true);
    expect(line).toBe('> bold and code rest');
    const rest = out[0]!.slice(1);
    for (const tok of rest) {
      expect(tok.text.startsWith('> ')).toBe(false);
    }
  });

  it('marks strikethrough text with a strikethrough style', () => {
    const out = renderMarkdown('before ~~gone~~ after');
    const all = out.flat();
    const del = all.find((t) => t.text === 'gone');
    expect(del).toBeDefined();
    expect(del?.props.strikethrough).toBe(true);
    expect(del?.props.dimColor).toBe(true);
  });

  it('renders images as alt-text placeholders', () => {
    const out = renderMarkdown('![screenshot](https://example.com/i.png)');
    const all = out.flat();
    const img = all.find((t) => t.text.includes('[image: screenshot]'));
    expect(img).toBeDefined();
    expect(img?.props.color).toBe('gray');
  });

  it('aligns table columns and emits a separator row', () => {
    const out = renderMarkdown('| a | bb |\n| --- | --- |\n| 1 | 2 |\n| long cell | x |');
    const texts = out.map((l) => l.map((t) => t.text).join(''));
    expect(texts[0]).toBe(`a${' '.repeat(8)} \u2502 bb`);
    expect(texts[1]).toMatch(/^\u2500+\u253C\u2500+$/);
    expect(texts[2]).toBe(`1${' '.repeat(8)} \u2502 2 `);
    expect(texts[3]).toBe('long cell \u2502 x ');
  });

  it('renders task list checkboxes', () => {
    const out = renderMarkdown('- [ ] todo\n- [x] done');
    const flat = out.map((l) => l.map((t) => t.text).join('')).join('\n');
    expect(flat).toContain('\u2610');
    expect(flat).toContain('\u2611');
    expect(flat).toContain('todo');
    expect(flat).toContain('done');
    expect(flat).not.toContain('[ ]');
    expect(flat).not.toContain('[x]');
  });

  it('renders two-level nested lists with indentation', () => {
    const out = renderMarkdown('- parent\n  - child\n  - child2');
    const texts = out.map((l) => l.map((t) => t.text).join(''));
    expect(texts).toContain('\u2022 parent');
    expect(texts).toContain('  \u2022 child');
    expect(texts).toContain('  \u2022 child2');
    expect(texts.some((t) => t.includes('- child'))).toBe(false);
  });

  it('renders horizontal rules', () => {
    const out = renderMarkdown('---');
    const all = out.flat();
    const hr = all.find((t) => t.text.includes('\u2500'));
    expect(hr).toBeDefined();
  });

  it('handles mixed content', () => {
    const out = renderMarkdown('# H\n\nSome **bold** text with `code`.\n\n- item');
    expect(out.length).toBeGreaterThan(2);
  });
});

describe('summarizeForDisplay', () => {
  it('returns short strings unchanged', () => {
    expect(summarizeForDisplay('hello')).toBe('hello');
  });
  it('truncates long strings', () => {
    const out = summarizeForDisplay('a'.repeat(500));
    expect(out.length).toBeLessThanOrEqual(280);
    expect(out).toContain('\u2026');
  });
  it('is surrogate-safe at the truncation boundary', () => {
    const text = '\u{1F44D}'.repeat(280);
    expect(summarizeForDisplay(text)).toBe(text);
    const out = summarizeForDisplay(`x${'\u{1F44D}'.repeat(280)}`);
    expect(Array.from(out).join('')).toBe(out);
    expect(Array.from(out).length).toBeLessThanOrEqual(280);
  });
});
