import type React from 'react';
import { sessionDisplayTitle } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import { IconClose } from '../../ui/index.js';
import { useNotifier } from '../overlays/toastBridge.js';

export type ContextChipModel = {
  key: string;
  label: string;
  copyValue: string | null;
  removable: boolean;
};

export function deriveContextChips(input: {
  cwd: string;
  projectName: string | null;
  sessionTitle: string | null;
  openFilePath: string | null;
  extraChips: readonly string[];
}): ContextChipModel[] {
  const chips: ContextChipModel[] = [];
  if (input.projectName !== null) {
    chips.push({
      key: 'chip-project',
      label: `project: ${input.projectName}`,
      copyValue: input.cwd.length > 0 ? input.cwd : null,
      removable: false,
    });
  }
  if (input.sessionTitle !== null) {
    chips.push({
      key: 'chip-session',
      label: `session: ${input.sessionTitle}`,
      copyValue: null,
      removable: false,
    });
  }
  if (input.openFilePath !== null) {
    chips.push({
      key: 'chip-file',
      label: input.openFilePath,
      copyValue: input.openFilePath,
      removable: true,
    });
  }
  input.extraChips.forEach((chip, index) => {
    chips.push({ key: `chip-extra-${index}`, label: chip, copyValue: chip, removable: true });
  });
  return chips;
}

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

export function ContextStack(): React.ReactElement | null {
  const cwd = useAppStore((s) => s.cwd);
  const projects = useAppStore((s) => s.projects);
  const id = useAppStore((s) => s.id);
  const messages = useAppStore((s) => s.messages);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const openFile = useAppStore((s) => s.openFile);
  const setOpenFile = useAppStore((s) => s.setOpenFile);
  const contextChips = useAppStore((s) => s.contextChips);
  const removeContextChip = useAppStore((s) => s.removeContextChip);
  const changeRecords = useAppStore((s) => s.changeRecords);
  const notify = useNotifier();

  const projectName = projects.find((p) => p.path === cwd)?.name ?? null;
  const sessionTitle =
    id !== null ? sessionDisplayTitle({ sessionId: id, messages, sessions, overrides }) : null;

  const chips = deriveContextChips({
    cwd,
    projectName,
    sessionTitle,
    openFilePath: openFile?.path ?? null,
    extraChips: contextChips,
  });

  // Repository context row (HELION_SHIP §6): the chosen folder is always
  // visible, and the confirmed-change count appears only when this run
  // actually confirmed writes. Branch/PR chips are omitted until a typed
  // Git metadata source exists — never fabricated from model output.
  if (projectName === null && cwd.length > 0) {
    chips.unshift({
      key: 'chip-folder',
      label: basename(cwd),
      copyValue: cwd,
      removable: false,
    });
  }
  if (changeRecords.length > 0) {
    const at = chips.findIndex((c) => c.key === 'chip-file' || c.key.startsWith('chip-extra-'));
    const changesChip: ContextChipModel = {
      key: 'chip-changes',
      label: `${changeRecords.length} ${changeRecords.length === 1 ? 'file' : 'files'} changed`,
      copyValue: null,
      removable: false,
    };
    if (at === -1) chips.push(changesChip);
    else chips.splice(at, 0, changesChip);
  }

  if (chips.length === 0) return null;

  const removeChip = (chip: ContextChipModel): void => {
    if (chip.key === 'chip-file' && openFile !== null) setOpenFile(null);
    if (chip.key.startsWith('chip-extra-')) {
      const index = Number(chip.key.slice('chip-extra-'.length));
      const value = contextChips[index];
      if (value !== undefined) removeContextChip(value);
    }
  };

  const copyValue = (value: string): void => {
    const clipboard: Clipboard | undefined = navigator.clipboard;
    if (clipboard === undefined) {
      notify('error', 'Copy failed');
      return;
    }
    clipboard
      .writeText(value)
      .then(() => notify('success', 'Copied'))
      .catch(() => notify('error', 'Copy failed'));
  };

  return (
    <div className="context-stack" role="region" aria-label="Context">
      {chips.map((chip) => (
        <span key={chip.key} className="context-chip">
          <button
            type="button"
            className="context-chip-label"
            disabled={chip.copyValue === null}
            onClick={() => {
              if (chip.copyValue !== null) copyValue(chip.copyValue);
            }}
            title={
              chip.key === 'chip-folder'
                ? (chip.copyValue ?? undefined)
                : chip.copyValue !== null
                  ? 'Copy path'
                  : undefined
            }
          >
            {chip.label}
          </button>
          {chip.removable ? (
            <button
              type="button"
              className="context-chip-remove"
              aria-label={`Remove ${chip.label} from context`}
              onClick={() => removeChip(chip)}
            >
              <IconClose size={16} />
            </button>
          ) : null}
        </span>
      ))}
    </div>
  );
}
