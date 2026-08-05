// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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

  it('renders side-by-side layout with two columns', () => {
    const before = 'a\nb\nc\nd';
    const after = 'a\nB\nc\nE';
    const { container } = render(
      <DiffView before={before} after={after} side="side-by-side" context={-1} />,
    );
    const gridDivs = Array.from(container.querySelectorAll('div')).filter((el) => {
      const style = (el as HTMLElement).getAttribute('style') ?? '';
      return style.includes('grid-template-columns');
    });
    expect(gridDivs.length).toBeGreaterThan(0);
  });
});
