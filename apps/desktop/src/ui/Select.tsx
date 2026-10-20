import { useId } from 'react';
import type React from 'react';

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean | undefined;
};

export type SelectProps = Omit<
  React.SelectHTMLAttributes<HTMLSelectElement>,
  'className' | 'children'
> & {
  options: SelectOption[];
  label?: string | undefined;
  className?: string | undefined;
};

export function Select({
  options,
  label,
  className,
  id,
  ...rest
}: SelectProps): React.ReactElement {
  const autoId = useId();
  const selectId = id ?? autoId;
  const classes = ['hl-select'];
  if (className) classes.push(className);
  const field = (
    <select id={selectId} className={classes.join(' ')} {...rest}>
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
  if (label === undefined) return field;
  return (
    <label className="hl-field" htmlFor={selectId}>
      <span className="hl-field-label">{label}</span>
      {field}
    </label>
  );
}
