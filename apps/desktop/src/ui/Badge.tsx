import type React from 'react';

export type BadgeVariant = 'neutral' | 'accent' | 'success' | 'warning' | 'error' | 'info';

export type BadgeProps = {
  variant?: BadgeVariant | undefined;
  children: React.ReactNode;
  className?: string | undefined;
};

export function Badge({
  variant = 'neutral',
  children,
  className,
}: BadgeProps): React.ReactElement {
  const classes = ['hl-badge', `hl-badge-${variant}`];
  if (className) classes.push(className);
  return <span className={classes.join(' ')}>{children}</span>;
}
