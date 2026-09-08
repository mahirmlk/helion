import { useId } from 'react';
import type React from 'react';

export type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'className'> & {
  label?: string | undefined;
  className?: string | undefined;
};

export function Input({ label, className, id, ...rest }: InputProps): React.ReactElement {
  const autoId = useId();
  const inputId = id ?? autoId;
  const classes = ['hl-input'];
  if (className) classes.push(className);
  const field = <input id={inputId} className={classes.join(' ')} {...rest} />;
  if (label === undefined) return field;
  return (
    <label className="hl-field" htmlFor={inputId}>
      <span className="hl-field-label">{label}</span>
      {field}
    </label>
  );
}
