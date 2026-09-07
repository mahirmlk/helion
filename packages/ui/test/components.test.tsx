// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DiffView } from '../src/components/DiffView.js';
import { Markdown } from '../src/components/Markdown.js';

describe('Markdown', () => {
  it('renders plain text', () => {
    render(<Markdown text="hello world" />);
    expect(screen.getByText(/hello world/)).toBeDefined();
  });

  it('renders headings and code spans', () => {
    const { container } = render(<Markdown text="# Title\n\nuse `npm test`" />);
    expect(container.textContent).toContain('Title');
    expect(container.textContent).toContain('npm test');
  });

  it('shows a streaming ellipsis when streaming is true', () => {
    const { container } = render(<Markdown text="partial" streaming />);
    expect(container.textContent).toContain('\u2026');
  });

  it('truncates to maxLines with a hidden-line note', () => {
    const text = '# H1\n\n## H2\n\n### H3\n\n#### H4';
    const { container } = render(<Markdown text={text} maxLines={2} />);
    expect(container.textContent).toContain('more lines hidden');
  });
});

describe('DiffView', () => {
  it('renders without crashing for empty input', () => {
    const { container } = render(<DiffView before="" after="" />);
    expect(container.firstChild).not.toBeNull();
  });

  it('shows adds and dels in unified mode', () => {
    const before = 'a\nb\nc';
    const after = 'a\nB\nc';
    const { container } = render(<DiffView before={before} after={after} filename="x.txt" />);
    expect(container.textContent).toContain('x.txt');
    expect(container.textContent).toContain('+');
    expect(container.textContent).toContain('-');
  });

  it('renders the left side only when side="left"', () => {
    const before = 'a\nb';
    const after = 'a\nB';
    const { container } = render(
      <DiffView before={before} after={after} side="left" context={-1} />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('b');
    expect(text).not.toContain('B');
    expect(text).toContain('-');
    expect(text).not.toContain('+');
  });

  it('renders the right side only when side="right"', () => {
    const before = 'a\nb';
    const after = 'a\nB';
    const { container } = render(
      <DiffView before={before} after={after} side="right" context={-1} />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('B');
    expect(text).not.toContain('b');
  });

  it('produces no duplicate React keys across separators and rows', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Three change regions separated by long context stretches → two separators.
    const before = ['A', 'm1', 'm2', 'm3', 'B', 'n1', 'n2', 'n3', 'C'].join('\n');
    const after = ['A2', 'm1', 'm2', 'm3', 'B2', 'n1', 'n2', 'n3', 'C2'].join('\n');
    const { container } = render(<DiffView before={before} after={after} context={0} />);
    expect((container.textContent ?? '').split('\u22EE').length - 1).toBe(2);
    const warnings = errorSpy.mock.calls.map((c) => c.join(' '));
    const dup = warnings.find((w) => w.includes('same key'));
    expect(dup).toBeUndefined();
    errorSpy.mockRestore();
  });

  it('does not emit a separator when nothing was elided', () => {
    const before = 'X\nf1\nf2\nf3\nf4\nf5';
    const after = 'Y\nf1\nf2\nf3\nf4\nf5';
    const { container } = render(<DiffView before={before} after={after} context={2} />);
    const text = container.textContent ?? '';
    expect(text).not.toContain('\u22EE');
    expect(text).toContain('Y');
  });

  it('emits a separator when context was actually elided', () => {
    const before = 'X\nmid1\nmid2\nmid3\nmid4\nY';
    const after = 'X2\nmid1\nmid2\nmid3\nmid4\nY2';
    const { container } = render(<DiffView before={before} after={after} context={1} />);
    const text = container.textContent ?? '';
    expect(text).toContain('\u22EE');
  });
});
