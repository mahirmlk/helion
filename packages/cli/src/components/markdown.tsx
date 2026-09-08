import { render } from '@helion/native';
import { type InlineToken, renderMarkdown } from '@helion/ui';
import { Box, Text } from 'ink';
import { useMemo } from 'react';

const { RenderCache } = render;

export type MarkdownProps = {
  text: string;
  streaming?: boolean;
  maxLines?: number;
};

export { renderMarkdown, summarizeForDisplay } from '@helion/ui';

// Completed markdown blocks are parsed once and cached (LRU); only the
// streaming tail block is re-parsed per delta, so a growing message costs
// O(tail) per frame instead of O(text). The key is the block's content hash:
// rendered tokens depend only on the block content, so hash collisions are
// harmless in practice.
const blockCache = new RenderCache<InlineToken[][]>(512);

const FENCE_RE = /^\s*(```|~~~)/;

/** Split markdown into top-level blocks on blank lines (outside fenced code).
 *  Exported for tests. */
export function splitMarkdownBlocks(text: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  // Track WHICH fence opened so a `~~~` line inside a ``` fence (fence-in-fence
  // docs) doesn't end the block early.
  let fenceMarker: string | null = null;
  for (const line of text.split('\n')) {
    const m = FENCE_RE.exec(line);
    if (m) {
      if (fenceMarker === null) fenceMarker = m[1] ?? '';
      else if (m[1] === fenceMarker) fenceMarker = null;
    }
    if (fenceMarker === null && line.trim().length === 0 && current.length > 0) {
      blocks.push(current.join('\n'));
      current = [];
      continue;
    }
    current.push(line);
  }
  const tail = current.join('\n');
  if (tail.length > 0) blocks.push(tail);
  return blocks;
}

function cachedBlockLines(block: string): InlineToken[][] {
  // Key on the block text itself: a 32-bit hash can collide across a long
  // session and silently return another block's tokens. The LRU bounds memory.
  return blockCache.getOrCompute(block, () => renderMarkdown(block));
}

export function Markdown({ text, streaming, maxLines }: MarkdownProps) {
  const blocks = useMemo(() => splitMarkdownBlocks(text), [text]);
  const rendered = useMemo(() => {
    return blocks.map((block, i) => {
      const isTail = streaming === true && i === blocks.length - 1;
      return { lines: isTail ? renderMarkdown(block) : cachedBlockLines(block) };
    });
  }, [blocks, streaming]);

  const totalLines = rendered.reduce((n, r) => n + r.lines.length, 0);
  const truncated = typeof maxLines === 'number' && totalLines > maxLines;
  let budget = truncated ? (maxLines ?? 0) : Number.POSITIVE_INFINITY;

  const visibleLines: Array<{ key: string; tokens: InlineToken[] }> = [];
  for (let i = 0; i < rendered.length && budget > 0; i++) {
    const lines = rendered[i]!.lines;
    const take = lines.length <= budget ? lines.length : budget;
    for (let j = 0; j < take; j++) {
      visibleLines.push({ key: `b${i}l${j}`, tokens: lines[j]! });
      budget -= 1;
    }
    // Blank separator between blocks, mirroring marked's 'space' token.
    if (i < rendered.length - 1 && budget > 0) {
      visibleLines.push({ key: `b${i}sep`, tokens: [] });
      budget -= 1;
    }
  }

  return (
    <Box flexDirection="column">
      {visibleLines.map((line) => (
        <MarkdownLine key={line.key} tokens={line.tokens} />
      ))}
      {streaming && <Text color="gray">…</Text>}
      {truncated && (
        <Text color="gray" dimColor>
          … ({(totalLines - (maxLines ?? 0)).toString()} more lines hidden)
        </Text>
      )}
    </Box>
  );
}

function MarkdownLine({ tokens }: { tokens: InlineToken[] }) {
  // Token order is fixed by the parsed markdown block, so the index is a
  // stable reconciliation identity.
  const keyed = tokens.map((tok, i) => ({ id: `t-${i}`, tok }));
  return (
    <Text>
      {keyed.map(({ id, tok }) => (
        <Text key={id} {...tok.props}>
          {tok.text}
        </Text>
      ))}
    </Text>
  );
}
