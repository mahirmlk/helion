import { useId } from 'react';
import type React from 'react';

export type ToggleProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string | undefined;
  disabled?: boolean | undefined;
  id?: string | undefined;
};

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
  id,
}: ToggleProps): React.ReactElement {
  const autoId = useId();
  const toggleId = id ?? autoId;
  const control = (
    <button
      type="button"
      id={toggleId}
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={checked ? 'hl-toggle hl-toggle-on' : 'hl-toggle'}
      onClick={() => onChange(!checked)}
    >
      <span className="hl-toggle-thumb" />
    </button>
  );
  if (label === undefined) return control;
  return (
    <span className="hl-toggle-row">
      {control}
      <label htmlFor={toggleId} className="hl-toggle-label">
        {label}
      </label>
    </span>
  );
}
