import { renderMarkdown } from '@helion/ui';
import { Box, Text } from 'ink';

export type MarkdownProps = {
  text: string;
  streaming?: boolean;
  maxLines?: number;
};

export { renderMarkdown, summarizeForDisplay } from '@helion/ui';

export function Markdown({ text, streaming, maxLines }: MarkdownProps) {
  const lines = renderMarkdown(text);
  const truncated = typeof maxLines === 'number' && lines.length > maxLines;
  const visible = truncated ? lines.slice(0, maxLines) : lines;

  return (
    <Box flexDirection="column">
      {visible.map((line, i) => (
        <MarkdownLine key={`line-${i}-${line.length}`} tokens={line} />
      ))}
      {streaming && <Text color="gray">…</Text>}
      {truncated && (
        <Text color="gray" dimColor>
          … ({(lines.length - (maxLines ?? 0)).toString()} more lines hidden)
        </Text>
      )}
    </Box>
  );
}

import type { InlineToken } from '@helion/ui';

function MarkdownLine({ tokens }: { tokens: InlineToken[] }) {
  return (
    <Text>
      {tokens.map((tok, i) => (
        <Text key={`tok-${i}-${tok.text.length}`} {...tok.props}>
          {tok.text}
        </Text>
      ))}
    </Text>
  );
}
