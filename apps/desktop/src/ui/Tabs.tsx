import { useRef } from 'react';
import type React from 'react';

export type TabItem = {
  id: string;
  label: React.ReactNode;
};

export type TabsProps = {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  'aria-label'?: string | undefined;
  className?: string | undefined;
};

export function Tabs({
  items,
  value,
  onChange,
  className,
  ...rest
}: TabsProps): React.ReactElement {
  const listRef = useRef<HTMLDivElement>(null);

  const move = (current: number, delta: number): void => {
    const next = (current + delta + items.length) % items.length;
    const nextItem = items[next];
    if (nextItem) {
      onChange(nextItem.id);
      const tabs = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      tabs?.[next]?.focus();
    }
  };

  const classes = ['hl-tabs'];
  if (className) classes.push(className);

  return (
    <div ref={listRef} role="tablist" className={classes.join(' ')} {...rest}>
      {items.map((item, index) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            id={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${item.id}-panel`}
            tabIndex={selected ? 0 : -1}
            className={selected ? 'hl-tab hl-tab-selected' : 'hl-tab'}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                move(index, 1);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                move(index, -1);
              }
            }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export type TabPanelProps = {
  tabId: string;
  active: boolean;
  children: React.ReactNode;
  className?: string | undefined;
};

export function TabPanel({
  tabId,
  active,
  children,
  className,
}: TabPanelProps): React.ReactElement {
  const classes = ['hl-tab-panel'];
  if (className) classes.push(className);
  return (
    <div
      id={`${tabId}-panel`}
      role="tabpanel"
      aria-labelledby={tabId}
      hidden={!active}
      className={classes.join(' ')}
    >
      {children}
    </div>
  );
}
