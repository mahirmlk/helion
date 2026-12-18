import { useRef } from 'react';
import type React from 'react';

export type SegmentedControlOption<T extends string> = {
  value: T;
  label: string;
};

export type SegmentedControlProps<T extends string> = {
  options: SegmentedControlOption<T>[];
  value: T;
  onChange: (value: T) => void;
  'aria-label'?: string | undefined;
  className?: string | undefined;
  disabled?: boolean | undefined;
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
  disabled = false,
  ...rest
}: SegmentedControlProps<T>): React.ReactElement {
  const groupRef = useRef<HTMLDivElement>(null);

  const move = (current: number, delta: number): void => {
    if (disabled) return;
    const next = (current + delta + options.length) % options.length;
    const nextOption = options[next];
    if (nextOption) {
      onChange(nextOption.value);
      const buttons = groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
      buttons?.[next]?.focus();
    }
  };

  const classes = ['hl-segmented'];
  if (className) classes.push(className);

  return (
    <div ref={groupRef} role="radiogroup" className={classes.join(' ')} {...rest}>
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            tabIndex={selected ? 0 : -1}
            className={
              selected ? 'hl-segmented-item hl-segmented-item-selected' : 'hl-segmented-item'
            }
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (disabled) return;
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                move(index, 1);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                move(index, -1);
              }
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
