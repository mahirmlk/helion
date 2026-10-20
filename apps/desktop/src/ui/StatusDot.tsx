import type React from 'react';

export type StatusDotTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export type StatusDotProps = {
  tone?: StatusDotTone | undefined;
  pulse?: boolean | undefined;
  label?: string | undefined;
};

export function StatusDot({
  tone = 'neutral',
  pulse = false,
  label,
}: StatusDotProps): React.ReactElement {
  const classes = ['hl-status-dot', `hl-status-dot-${tone}`];
  if (pulse) classes.push('hl-status-dot-pulse');
  return (
    <span
      className={classes.join(' ')}
      role="img"
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
    />
  );
}
