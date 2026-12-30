'use client';

import { useEffect, useState } from 'react';
import { Copy, Check } from 'lucide-react';

export function CopySteps({ steps }: { steps: string }) {
  const [label, setLabel] = useState('Copy command');
  useEffect(() => {
    if (label === 'Copy command') return;
    const timer = setTimeout(() => setLabel('Copy command'), 2400);
    return () => clearTimeout(timer);
  }, [label]);
  return (
    <button
      type="button"
      className="copy-command"
      title={label}
      aria-live="polite"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(steps);
          setLabel('Copied');
        } catch {
          setLabel('Select and copy the command');
        }
      }}
    >
      {label === 'Copied' ? <Check size={17} /> : <Copy size={17} />}
      <span className={label === 'Copy command' ? 'sr-only' : 'copy-status'}>{label}</span>
    </button>
  );
}
