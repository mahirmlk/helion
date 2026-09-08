import type React from 'react';

export type SkeletonProps = {
  width?: number | string | undefined;
  height?: number | string | undefined;
  rounded?: boolean | undefined;
  className?: string | undefined;
};

export function Skeleton({
  width,
  height = 12,
  rounded = false,
  className,
}: SkeletonProps): React.ReactElement {
  const classes = ['hl-skeleton'];
  if (rounded) classes.push('hl-skeleton-rounded');
  if (className) classes.push(className);
  return <span className={classes.join(' ')} style={{ width, height }} aria-hidden="true" />;
}
