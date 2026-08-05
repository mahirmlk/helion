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
});
