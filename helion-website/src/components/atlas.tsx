'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { initialDemo, toggleFix, checkExamples, type Demo } from '@/lib/demo';

function useSample() {
  const [state, setState] = useState(initialDemo);
  function update(change: Partial<Demo>) {
    setState((previous) => ({ ...previous, ...change }));
  }
  function reset() {
    setState({ ...initialDemo, message: 'Demo reset. The original search and plan are restored.' });
  }
  function check() {
    const checks = checkExamples(state.applied);
    update({
      checks,
      message: checks.filter((c) => c.passed).length + ' of ' + checks.length + ' checks passed.',
    });
  }
  return { state, update, reset, check, toggle: () => setState(toggleFix) };
}
const AtlasContext = createContext<ReturnType<typeof useSample> | null>(null);

export function Atlas({ children }: { children: ReactNode }) {
  const sample = useSample();
  return (
    <AtlasContext.Provider value={sample}>
      {children}
      <span className="sr-only" role="status">
        {sample.state.message}
      </span>
    </AtlasContext.Provider>
  );
}
export function useAtlas() {
  const value = useContext(AtlasContext);
  if (!value) throw new Error('Atlas controls require a sample workspace');
  return value;
}
