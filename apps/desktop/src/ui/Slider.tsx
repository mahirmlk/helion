import { useId } from 'react';
import type React from 'react';

export type SliderProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type' | 'className'
> & {
  label?: string | undefined;
  className?: string | undefined;
};

export function Slider({ label, className, id, ...rest }: SliderProps): React.ReactElement {
  const autoId = useId();
  const sliderId = id ?? autoId;
  const classes = ['hl-slider'];
  if (className) classes.push(className);
  const field = <input id={sliderId} type="range" className={classes.join(' ')} {...rest} />;
  if (label === undefined) return field;
  return (
    <label className="hl-field" htmlFor={sliderId}>
      <span className="hl-field-label">{label}</span>
      {field}
    </label>
  );
}
