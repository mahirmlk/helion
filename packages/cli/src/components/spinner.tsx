import { render } from '@helion/native';
import { Box, Text } from 'ink';
import { useSpinner } from '../render/hooks.js';

const { SPINNER_FRAMES } = render;
export type SpinnerFrames = render.SpinnerFrames;

export type SpinnerProps = {
  frames?: readonly string[];
  fps?: number;
  color?: string;
  label?: string;
};

/**
 * Animated spinner backed by the shared render engine. Uses the active
 * theme's spinner frames by default; pass `frames` to override.
 */
export function Spinner({ frames, fps, color, label }: SpinnerProps): React.ReactElement {
  const frame = useSpinner(frames ?? SPINNER_FRAMES.dots, fps ?? 12);
  return (
    <Box>
      {color ? <Text color={color}>{frame}</Text> : <Text>{frame}</Text>}
      {label ? color ? <Text color={color}>{label}</Text> : <Text>{label}</Text> : null}
    </Box>
  );
}
