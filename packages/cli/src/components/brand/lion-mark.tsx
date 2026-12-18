import { Box, Text } from 'ink';
import { memo } from 'react';
import { useTheme } from '../../hooks/use-theme.js';
import { lionRows, lionTints, supportsTruecolor } from './lion.js';

/**
 * The lion in terminal cells. No background, no bold, no animation.
 * Truecolor terminals get the gold-to-copper ramp; other profiles get
 * the theme accent as a single high-contrast foreground.
 */
export const LionMark = memo(function LionMark(): React.ReactElement {
  const theme = useTheme();
  const ramp = supportsTruecolor(process.env);
  return (
    <Box flexDirection="column">
      {lionRows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static mask rows; index is the stable identity per HELION_TUI.md §3
        <Text key={i} color={ramp ? (lionTints[i] ?? theme.ink.accent) : theme.ink.accent}>
          {row}
        </Text>
      ))}
    </Box>
  );
});
