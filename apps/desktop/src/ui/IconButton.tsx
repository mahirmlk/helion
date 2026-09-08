import type React from 'react';
import { Tooltip } from './Tooltip.js';

export type IconButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  label: string;
};

export function IconButton({
  label,
  className,
  type = 'button',
  ...rest
}: IconButtonProps): React.ReactElement {
  const classes = ['hl-icon-button'];
  if (className) classes.push(className);
  return (
    <Tooltip label={label}>
      <button type={type} className={classes.join(' ')} aria-label={label} {...rest} />
    </Tooltip>
  );
}
