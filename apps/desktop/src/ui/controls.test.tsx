// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { SegmentedControl } from './SegmentedControl.js';
import { Select } from './Select.js';
import { Slider } from './Slider.js';
import { Toggle } from './Toggle.js';

afterEach(() => {
  cleanup();
});

const OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
] as const;

type Theme = (typeof OPTIONS)[number]['value'];

function HookedSegmented(): React.ReactElement {
  const [value, setValue] = useState<Theme>('light');
  return (
    <SegmentedControl aria-label="Theme" options={[...OPTIONS]} value={value} onChange={setValue} />
  );
}

describe('SegmentedControl', () => {
  it('renders a radiogroup with one checked radio', () => {
    render(<HookedSegmented />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    expect(group).toBeDefined();
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('false');
  });

  it('selects on click', () => {
    const onChange = vi.fn();
    render(<SegmentedControl options={[...OPTIONS]} value="light" onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onChange).toHaveBeenCalledWith('dark');
  });

  it('moves with ArrowRight and updates through hooked state', () => {
    render(<HookedSegmented />);
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Light' }), { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Dark' }));
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Dark' }), { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('true');
  });

  it('moves with ArrowLeft', () => {
    const onChange = vi.fn();
    render(<SegmentedControl options={[...OPTIONS]} value="system" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('radio', { name: 'System' }), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenCalledWith('dark');
  });
});

describe('Toggle', () => {
  it('renders role switch with aria-checked', () => {
    render(<Toggle checked={false} onChange={() => {}} label="Auto-save" />);
    const control = screen.getByRole('switch', { name: 'Auto-save' });
    expect(control.getAttribute('aria-checked')).toBe('false');
  });

  it('toggles on click', () => {
    const onChange = vi.fn();
    render(<Toggle checked onChange={onChange} label="Auto-save" />);
    fireEvent.click(screen.getByRole('switch', { name: 'Auto-save' }));
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('flips through hooked state', () => {
    function Hooked(): React.ReactElement {
      const [on, setOn] = useState(false);
      return <Toggle checked={on} onChange={setOn} label="Auto-save" />;
    }
    render(<Hooked />);
    const control = screen.getByRole('switch', { name: 'Auto-save' });
    fireEvent.click(control);
    expect(control.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(control);
    expect(control.getAttribute('aria-checked')).toBe('false');
  });

  it('renders a bare switch without a label', () => {
    render(<Toggle checked={false} onChange={() => {}} />);
    expect(screen.getByRole('switch')).toBeDefined();
  });
});

describe('Select', () => {
  const selectOptions = [
    { value: 'sonnet', label: 'Claude Sonnet' },
    { value: 'opus', label: 'Claude Opus' },
  ];

  it('renders options and selects a value', () => {
    function Hooked(): React.ReactElement {
      const [value, setValue] = useState('sonnet');
      return (
        <Select
          options={selectOptions}
          value={value}
          onChange={(event) => setValue(event.currentTarget.value)}
          label="Model"
        />
      );
    }
    render(<Hooked />);
    const select = screen.getByLabelText('Model') as HTMLSelectElement;
    expect(select.value).toBe('sonnet');
    fireEvent.change(select, { target: { value: 'opus' } });
    expect(select.value).toBe('opus');
  });

  it('associates the label with the control', () => {
    render(<Select options={selectOptions} value="sonnet" onChange={() => {}} label="Model" />);
    expect(screen.getByLabelText('Model')).toBeDefined();
  });
});

describe('Slider', () => {
  it('associates the label with the control and emits change events', () => {
    const onChange = vi.fn();
    render(<Slider label="Volume" defaultValue={30} onChange={onChange} />);
    const slider = screen.getByLabelText('Volume') as HTMLInputElement;
    expect(slider.getAttribute('type')).toBe('range');
    fireEvent.change(slider, { target: { value: '70' } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('renders a bare slider without a label', () => {
    render(<Slider aria-label="Bare slider" defaultValue={10} />);
    expect(screen.getByRole('slider')).toBeDefined();
  });
});
