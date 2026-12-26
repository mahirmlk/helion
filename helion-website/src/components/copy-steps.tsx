'use client';

import { useEffect, useState } from 'react';
import { Copy, Check } from 'lucide-react';

export function CopySteps({ steps }: { steps: string }) {
  const [label, setLabel] = useState('Copy');
  useEffect(() => {
    if (label !== 'Copied') return;
    const timer = setTimeout(() => setLabel('Copy'), 2000);
    return () => clearTimeout(timer);
  }, [label]);
  return (
    <button
      type="button"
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
      {label === 'Copied' ? <Check size={16} /> : <Copy size={16} />}
      {label}
    </button>
  );
}
