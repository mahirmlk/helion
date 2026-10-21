import { useEffect, useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog, Select, type SelectOption } from '../../ui/index.js';
import './sessions.css';

export type StartWithOption = 'empty' | 'continue' | 'review' | 'fix-tests';

const START_WITH_OPTIONS: {
  value: StartWithOption;
  label: string;
  available: boolean;
}[] = [
  { value: 'empty', label: 'Empty', available: true },
  { value: 'continue', label: 'Continue from current', available: true },
  { value: 'review', label: 'Review project', available: false },
  { value: 'fix-tests', label: 'Fix failing tests', available: false },
];

export function NewSessionSheet(props: {
  open: boolean;
  onClose(): void;
}): React.ReactElement {
  const { open, onClose } = props;
  const cwd = useAppStore((s) => s.cwd);
  const projects = useAppStore((s) => s.projects);
  const model = useAppStore((s) => s.model);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const startSession = useAppStore((s) => s.startSession);
  const navigate = useAppStore((s) => s.navigate);
  const [projectPath, setProjectPath] = useState(cwd);
  const [startWith, setStartWith] = useState<StartWithOption>('empty');

  useEffect(() => {
    if (open) {
      setProjectPath(cwd);
      setStartWith('empty');
    }
  }, [open, cwd]);

  const projectOptions: SelectOption[] = projects
    .slice()
    .sort((a, b) =>
      a.path === projectPath ? -1 : b.path === projectPath ? 1 : b.lastOpenedAt - a.lastOpenedAt,
    )
    .map((p) => ({ value: p.path, label: p.name }));

  if (projectPath.length > 0 && !projectOptions.some((o) => o.value === projectPath)) {
    const norm = projectPath.replace(/\\/g, '/').replace(/\/+$/, '');
    const slash = norm.lastIndexOf('/');
    projectOptions.unshift({
      value: projectPath,
      label: slash === -1 ? norm : norm.slice(slash + 1),
    });
  }

  const latestSession = sessions
    .filter((s) => overrides[s.id]?.archived !== true)
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];

  const create = (): void => {
    onClose();
    if (startWith === 'continue' && latestSession !== undefined) {
      navigate({ name: 'chat', sessionId: latestSession.id });
      return;
    }
    void startSession(projectPath, model ?? undefined);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New session"
      onConfirm={create}
      className="new-session-sheet"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={create} disabled={projectPath.length === 0}>
            Create session
          </Button>
        </>
      }
    >
      <div className="new-session-field">
        <Select
          label="Project"
          aria-label="Project"
          value={projectPath}
          onChange={(e) => setProjectPath(e.target.value)}
          options={projectOptions}
        />
      </div>
      <div className="new-session-field">
        <Select
          label="Model"
          aria-label="Model"
          value={model ?? ''}
          disabled
          options={[{ value: model ?? '', label: model !== null ? model : 'Default model' }]}
        />
      </div>
      <fieldset className="new-session-startwith">
        <legend>Start with</legend>
        {START_WITH_OPTIONS.map((option) => (
          <label key={option.value} className="new-session-option">
            <input
              type="radio"
              name="new-session-start-with"
              value={option.value}
              checked={startWith === option.value}
              disabled={!option.available}
              onChange={() => setStartWith(option.value)}
            />
            <span>
              {option.label}
              {option.available ? '' : ' (not yet available)'}
            </span>
          </label>
        ))}
        {startWith === 'continue' && latestSession === undefined ? (
          <div className="new-session-note">
            No recent session to continue — a new session will be created.
          </div>
        ) : null}
      </fieldset>
    </Dialog>
  );
}
