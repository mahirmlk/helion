import { Box, Text, useStdout } from 'ink';
import { memo } from 'react';
import { useTheme } from '../../hooks/use-theme.js';
import { supportsTruecolor } from '../../lib/terminal-colors.js';
import { lionMarker } from './lion-output.js';
import type { standardLion } from './lion.js';

export const LionMark = memo(function LionMark({
  lion,
}: { lion: typeof standardLion }): React.ReactElement {
  const { ink } = useTheme();
  const { stdout } = useStdout();
  const marker = lionMarker(stdout, lion);
  if (marker) {
    return (
      <Box width={lion.width} height={lion.rows.length} flexShrink={0} alignItems="flex-end">
        <Text>{marker}</Text>
      </Box>
    );
  }
  const color = supportsTruecolor(process.env);
  return (
    <Box flexDirection="column" width={lion.width} flexShrink={0}>
      {lion.rows.map(({ line, mask, runs }) => (
        <Text key={line} color={ink.accent}>
          {color
            ? runs.map(({ start, text, color: foreground, background }) => (
                <Text
                  key={start}
                  color={foreground ?? ink.accent}
                  {...(background ? { backgroundColor: background } : {})}
                >
                  {text}
                </Text>
              ))
            : mask}
        </Text>
      ))}
    </Box>
  );
});
