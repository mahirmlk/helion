import type React from 'react';

export type ShortcutProps = {
  keys: string[];
  className?: string | undefined;
};

export function Shortcut({ keys, className }: ShortcutProps): React.ReactElement {
  const classes = ['hl-shortcut'];
  if (className) classes.push(className);
  return (
    <span className={classes.join(' ')} aria-label={keys.join(' plus ')}>
      {keys.map((key) => (
        <kbd key={key} className="hl-shortcut-key">
          {key}
        </kbd>
      ))}
    </span>
  );
}
