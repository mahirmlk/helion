import { useState } from 'react';
import { loadJson, saveJson } from '../../lib/persist.js';
import { COMPOSER_MAX_LENGTH } from '../../state/slices/composer.js';
import { useAppStore } from '../../state/store.js';
import {
  Dialog,
  IconButton,
  IconDiff,
  IconEdit,
  IconFiles,
  IconListChecks,
  IconPin,
  IconTerminal,
  IconTrash,
} from '../../ui/index.js';

const starters = [
  {
    label: 'Explore the code',
    icon: IconFiles,
    prompt: 'Explain the structure of this project and walk me through its main entry points.',
  },
  {
    label: 'Review changes',
    icon: IconDiff,
    prompt:
      'Review my current changes for bugs and regressions. Include file paths and line numbers.',
  },
  {
    label: 'Find test gaps',
    icon: IconListChecks,
    prompt:
      'Identify untested behavior in this project and suggest the most valuable tests to add.',
  },
  {
    label: 'Debug an issue',
    icon: IconTerminal,
    prompt:
      'Help me reproduce this issue, trace the root cause, and propose a minimal fix. The issue is ',
  },
];

const projectStarters = [
  {
    label: 'Try a sample edit',
    icon: IconEdit,
    prompt:
      'Suggest a small, focused edit to improve readability in this project. Explain the change before editing.',
  },
  {
    label: 'Review a plan',
    icon: IconListChecks,
    prompt: 'Explore this project and propose a step by step plan for improving test coverage.',
  },
];

const key = 'helion.prompts.v1';

function loadPrompts() {
  const data = loadJson<unknown>(key, []);
  return Array.isArray(data)
    ? data.filter(
        (p): p is string =>
          typeof p === 'string' && p.trim().length > 0 && p.length <= COMPOSER_MAX_LENGTH,
      )
    : [];
}

export function PromptShelf({
  target = 'chat-composer',
  projectHome = false,
}: { target?: string; projectHome?: boolean }) {
  const draft = useAppStore((s) => s.draft);
  const setDraft = useAppStore((s) => s.setDraft);
  const [library, setLibrary] = useState(false);
  const [prompts, setPrompts] = useState(loadPrompts);
  const current = draft.trim();
  const update = (next: string[]) => {
    saveJson(key, next);
    setPrompts(next);
  };
  function insert(text: string) {
    const next = current && current !== text ? `${draft}\n${text}` : text;
    setDraft(next);
    setLibrary(false);
    if (library) window.setTimeout(() => document.getElementById(target)?.focus(), 0);
    else document.getElementById(target)?.focus();
  }
  return (
    <div className="prompt-shelf" role="group" aria-label="Prompt shortcuts">
      {(!current || projectHome) &&
        (projectHome ? projectStarters : starters).map(({ label, icon: Icon, prompt }) => (
          <button
            key={label}
            type="button"
            title={prompt}
            disabled={!!current && draft.length + prompt.length + 1 > COMPOSER_MAX_LENGTH}
            onClick={() => insert(prompt)}
          >
            <Icon />
            {label}
          </button>
        ))}
      <button type="button" onClick={() => setLibrary(true)}>
        <IconPin />
        {prompts.length ? `Saved prompts (${prompts.length})` : 'Saved prompts'}
      </button>
      {current && !prompts.includes(current) && (
        <button
          type="button"
          disabled={current.length > COMPOSER_MAX_LENGTH}
          onClick={() => update([current, ...prompts])}
        >
          Save prompt
        </button>
      )}
      <Dialog open={library} title="Saved prompts" onClose={() => setLibrary(false)}>
        <p className="prompt-information">
          {prompts.length
            ? 'Choose a prompt to add it to your draft.'
            : 'Write a draft, then choose Save prompt to reuse it here.'}{' '}
          Saved prompts stay on this device.
        </p>
        {prompts.map((p) => (
          <div key={p} className="prompt-item">
            <button
              type="button"
              onClick={() => insert(p)}
              disabled={
                !!current && current !== p && draft.length + p.length + 1 > COMPOSER_MAX_LENGTH
              }
              title={p}
            >
              {p}
            </button>
            <IconButton
              label="Remove saved prompt"
              onClick={() => update(prompts.filter((item) => item !== p))}
            >
              <IconTrash />
            </IconButton>
          </div>
        ))}
      </Dialog>
    </div>
  );
}
