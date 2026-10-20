import { useEffect } from 'react';
import { useAppStore } from '../../state/store.js';
import { IconPlus } from '../../ui/icons.js';
import { EmptyState } from '../../ui/index.js';
import './terminal.css';

export function TerminalPanel(): React.ReactElement {
  const terminals = useAppStore((s) => s.terminals);
  const setAvailable = useAppStore((s) => s.setAvailable);

  useEffect(() => {
    setAvailable(false);
  }, [setAvailable]);

  return (
    <div className="terminal-panel" data-testid="terminal-panel">
      <div className="terminal-tabs" aria-label="Terminal sessions">
        {terminals.map((terminal) => (
          <button
            key={terminal.id}
            type="button"
            className={
              terminal.id === terminals[terminals.length - 1]?.id
                ? 'terminal-tab terminal-tab-active'
                : 'terminal-tab'
            }
            disabled
          >
            {terminal.name}
          </button>
        ))}
        <button
          type="button"
          className="terminal-tab terminal-tab-add"
          disabled
          aria-label="New terminal"
        >
          <IconPlus size={16} />
        </button>
      </div>
      <div className="terminal-body">
        <EmptyState
          title="Terminal requires sidecar support (not yet available)"
          description="Helion will run shell sessions here once the agent runtime adds terminal support. Nothing is simulated in the meantime."
        />
      </div>
    </div>
  );
}
