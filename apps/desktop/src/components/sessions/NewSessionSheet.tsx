import { useEffect, useState } from 'react';
import type React from 'react';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog, IconFolder, Input, Select, type SelectOption } from '../../ui/index.js';
import './sessions.css';

export type StartWithOption = 'empty' | 'continue' | 'review' | 'fix-tests';

const START_WITH_OPTIONS: {
  value: StartWithOption;
  label: string;
  prompt?: string;
}[] = [
  { value: 'empty', label: 'Empty' },
  { value: 'continue', label: 'Continue from current' },
  {
    value: 'review',
    label: 'Review project',
    prompt: 'Review this project and summarize the most important issues, with file references.',
  },
  {
    value: 'fix-tests',
    label: 'Fix failing tests',
    prompt: 'Run the relevant tests, identify why they fail, and propose a focused fix.',
  },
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
  const [modelId, setModelId] = useState(model ?? '');
  const running = useAppStore((s) => s.running || s.startingSession);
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

  const create = async (): Promise<void> => {
    if (!projectPath || running) return;
    onClose();
    if (projectPath === cwd && startWith === 'continue' && latestSession !== undefined) {
      navigate({ name: 'chat', sessionId: latestSession.id });
      return;
    }
    const prompt = START_WITH_OPTIONS.find((option) => option.value === startWith)?.prompt;
    await startSession(projectPath, modelId.trim() || undefined);
    const current = useAppStore.getState();
    if (
      prompt &&
      current.id &&
      !current.error &&
      current.cwd === projectPath &&
      !current.draft.trim()
    )
      current.setDraft(prompt);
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
          <Button onClick={create} disabled={!projectPath || running}>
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
          onChange={(e) => {
            setProjectPath(e.target.value);
            setStartWith('empty');
          }}
          options={projectOptions}
        />
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={async () => {
          const path = await pickProjectFolder();
          if (path) {
            setProjectPath(path);
            setStartWith('empty');
          }
        }}
      >
        <IconFolder /> Browse folders
      </Button>
      <div className="new-session-field">
        <Input
          label="Model"
          value={modelId}
          disabled={startWith === 'continue' && !!latestSession}
          onChange={(event) => setModelId(event.target.value)}
          placeholder="Default model"
        />
      </div>
      {running && (
        <p role="status">Wait for the current run to finish before starting a session.</p>
      )}
      <fieldset className="new-session-startwith">
        <legend>Start with</legend>
        {START_WITH_OPTIONS.map((option) => (
          <label key={option.value} className="new-session-option">
            <input
              type="radio"
              name="new-session-start-with"
              value={option.value}
              checked={startWith === option.value}
              disabled={option.value === 'continue' && projectPath !== cwd}
              onChange={() => setStartWith(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
        {(startWith === 'review' || startWith === 'fix-tests') && (
          <div className="new-session-note">
            Starts with an editable prompt. Any existing draft takes precedence.
          </div>
        )}
        {startWith === 'continue' && latestSession === undefined ? (
          <div className="new-session-note">
            No recent session to continue — a new session will be created.
          </div>
        ) : null}
      </fieldset>
    </Dialog>
  );
}
