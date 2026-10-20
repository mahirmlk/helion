import { useState } from 'react';
import type React from 'react';

export type TooltipPlacement = 'top' | 'bottom';

export type TooltipProps = {
  label: string;
  children: React.ReactElement;
  placement?: TooltipPlacement | undefined;
};

export function Tooltip({
  label,
  children,
  placement = 'bottom',
}: TooltipProps): React.ReactElement {
  const [visible, setVisible] = useState(false);

  return (
    <span
      className="hl-tooltip"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocusCapture={() => setVisible(true)}
      onBlurCapture={() => setVisible(false)}
    >
      {children}
      {visible ? (
        <span role="tooltip" className={`hl-tooltip-bubble hl-tooltip-${placement}`}>
          {label}
        </span>
      ) : null}
    </span>
  );
}
