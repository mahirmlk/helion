import type React from 'react';

export type SpinnerProps = {
  size?: number | undefined;
  className?: string | undefined;
};

export function Spinner({ size = 16, className }: SpinnerProps): React.ReactElement {
  const classes = ['hl-spinner'];
  if (className) classes.push(className);
  return (
    <span
      className={classes.join(' ')}
      role="status"
      aria-label="Loading"
      style={{ width: size, height: size }}
    />
  );
}
