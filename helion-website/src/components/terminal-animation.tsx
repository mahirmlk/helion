'use client';

import { ArrowRight, CornerDownLeft, RotateCcw } from 'lucide-react';
import { commands, files, response, task } from '@/lib/demo';
import { links, release } from '@/lib/product';
import { useAtlas } from './atlas';

export function Terminal() {
  const { state, update, reset } = useAtlas();
  const { history, index, input, command, applied } = state;
  function run(value: string) {
    const next = value.trim();
    if (!next) return;
    update({
      command: next,
      history: next === 'clear' ? [] : [...history.slice(-19), next],
      input: '',
      index: 0,
      message: '',
    });
  }
  return (
    <div className="console">
      <div className="window-bar">
        <span className="lights" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        Atlas · Simulated workspace
        <button onClick={reset} aria-label="Reset demo" title="Reset demo">
          <RotateCcw size={17} />
        </button>
      </div>
      <div className="screen">
        <div className="output" aria-live="polite">
          {command === 'clear' ? (
            <div className="welcome">
              <span className="mark" />
              <div>
                <strong>Helion {release.version}</strong>
                <pre>
                  ~/projects/atlas · main{'\n'}Ollama · local{'\n'}Recent sessions{'\n'}Fix blank
                  searches{'\n'}Index city guides
                </pre>
              </div>
            </div>
          ) : (
            <>
              <strong>
                <span className="mark" />
                {command}
              </strong>
              <pre>{response(command, applied)}</pre>
              {command.split(/\s+/)[0] === '/doctor' && (
                <a href={links.commands + '#system'}>Read about /doctor</a>
              )}
            </>
          )}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(input);
          }}
        >
          <strong>❯</strong>
          <input
            aria-label="Terminal command"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={80}
            value={input}
            placeholder="Type /help for commands"
            onChange={(event) => update({ input: event.target.value, index: 0 })}
            onKeyDown={(event) => {
              if (event.key === 'Escape') run('clear');
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                const next = Math.max(
                  0,
                  Math.min(history.length, index + (event.key === 'ArrowUp' ? 1 : -1)),
                );
                update({ index: next, input: next ? (history.at(-next) ?? '') : '' });
              }
            }}
          />
          <button aria-label="Run demo command">
            <CornerDownLeft size={17} />
          </button>
        </form>
        <div className="status">
          <span>↑↓ History</span>
          <button onClick={() => run('clear')}>Welcome</button>
        </div>
        <div className="commands">
          <a
            id="review-fix"
            className="pill"
            href="#desktop"
            onClick={() => update({ view: 'Changes', file: files[0] })}
          >
            {commands['/diff'].label} <ArrowRight size={16} />
          </a>
          <button onClick={() => run(task)}>{commands['/plan'].label}</button>
          <button onClick={() => run('/doctor')}>{commands['/doctor'].label}</button>
        </div>
      </div>
    </div>
  );
}
