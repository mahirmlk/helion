import { useId } from 'react';
import type React from 'react';

export type TextareaProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> & {
  label?: string | undefined;
  className?: string | undefined;
};

export function Textarea({
  label,
  className,
  id,
  rows = 3,
  ...rest
}: TextareaProps): React.ReactElement {
  const autoId = useId();
  const textareaId = id ?? autoId;
  const classes = ['hl-textarea'];
  if (className) classes.push(className);
  const field = <textarea id={textareaId} rows={rows} className={classes.join(' ')} {...rest} />;
  if (label === undefined) return field;
  return (
    <label className="hl-field" htmlFor={textareaId}>
      <span className="hl-field-label">{label}</span>
      {field}
    </label>
  );
}
