import {
  type CommandSpec,
  findCommand,
  matchCommands,
  requiresArguments,
  requiresConfirmation,
  suggestCommand,
} from './slash.js';

/**
 * One resolver for every entry point (typed slash input, palette, global
 * search, keybindings, workflows) — HELION_TUI.md §4. Identity (exact
 * name/alias, case-insensitive) always wins over prefix selection unless
 * the user explicitly navigated to a different row. Nothing here has
 * side effects: outcomes are descriptive; ChatApp executes them.
 */

export type ActionSource = 'typed' | 'palette' | 'search' | 'binding' | 'workflow';

export type SlashOutcome =
  /** Execute the command now (no arguments pending). */
  | { kind: 'run'; id: string }
  /** Replace the draft with `draft` and stay in the editor. */
  | { kind: 'fill'; draft: string; hint: string }
  /** Show a confirmation tied to this exact action before any effect. */
  | { kind: 'confirm'; id: string; args: string }
  /** Not a known command: keep the draft, suggest the closest name. */
  | { kind: 'unknown'; token: string; suggestion: string }
  /** Lone `/` with Enter pressed: inert by design (never a model call). */
  | { kind: 'none' };

/**
 * Tab completion for a slash command argument value (HELION_TUI §4):
 * `/model gp<Tab>` completes from the same identity data dispatch uses
 * (configured models, session ids, theme ids). `beforeCursor` is the
 * draft up to the cursor; returns the completed prefix or null when the
 * input is not an argument position or nothing matches. An empty partial
 * completes to the first candidate (deterministic caller order).
 */
export function completeArgumentValue(
  beforeCursor: string,
  candidates: readonly string[],
): string | null {
  const match = /^(\/\S+\s+)(\S*)$/.exec(beforeCursor);
  if (!match) return null;
  const partial = match[2]!;
  const lower = partial.toLowerCase();
  // Already an exact candidate: Tab is a no-op (never extend to a longer name).
  if (candidates.some((c) => c.toLowerCase() === lower)) return null;
  const found =
    candidates.find((c) => c.toLowerCase().startsWith(lower)) ??
    (partial.length === 0 ? candidates[0] : undefined);
  if (found === undefined) return null;
  return `${match[1]!}${found}`;
}

export function resolveSlashToken(
  token: string,
  selectedId: string | undefined,
  navigated: boolean,
): SlashOutcome {
  if (token.length === 0) return { kind: 'none' };
  const exact = findCommand(token);
  const selected = selectedId !== undefined ? findCommand(selectedId) : undefined;
  // The user explicitly moved to a different row: Enter fills that row and
  // never dispatches the typed token behind their back.
  if (navigated && selected !== undefined && selected.name !== exact?.name) {
    return {
      kind: 'fill',
      draft: `/${selected.name}${requiresArguments(selected) ? ' ' : ''}`,
      hint: 'Enter Fill',
    };
  }
  if (exact !== undefined && (!navigated || selected?.name === exact.name)) {
    if (requiresArguments(exact)) {
      return { kind: 'fill', draft: `/${exact.name} `, hint: 'Enter Choose' };
    }
    if (requiresConfirmation(exact)) {
      return { kind: 'confirm', id: exact.name, args: '' };
    }
    return { kind: 'run', id: exact.name };
  }
  const candidates = matchCommands(token);
  const fillTarget =
    selected !== undefined && candidates.some((c) => c.name === selected.name)
      ? selected
      : candidates[0];
  if (fillTarget !== undefined) {
    return {
      kind: 'fill',
      draft: `/${fillTarget.name}${requiresArguments(fillTarget) ? ' ' : ''}`,
      hint: 'Enter Fill',
    };
  }
  return { kind: 'unknown', token, suggestion: suggestCommand(token) };
}

export type DispatchOutcome =
  | { kind: 'run'; id: string; args: string }
  | { kind: 'fill'; draft: string }
  | { kind: 'confirm'; id: string; args: string };

/**
 * Second stage, once arguments exist (or a palette/search entry without
 * arguments is activated): required-argument commands open an editor
 * instead of dispatching empty, confirmation-gated commands always
 * confirm, everything else runs.
 */
export function resolveDispatch(spec: CommandSpec, args: string): DispatchOutcome {
  const trimmed = args.trim();
  if (requiresArguments(spec) && trimmed.length === 0) {
    return { kind: 'fill', draft: `/${spec.name} ` };
  }
  if (requiresConfirmation(spec)) {
    return { kind: 'confirm', id: spec.name, args: trimmed };
  }
  return { kind: 'run', id: spec.name, args: trimmed };
}

/** Footer hint for the highlighted state, per the §4 contract. */
export function enterHint(outcome: SlashOutcome): string {
  switch (outcome.kind) {
    case 'run':
      return 'Enter Run';
    case 'confirm':
      return 'Enter Review';
    case 'fill':
      return outcome.hint;
    case 'unknown':
      return 'Enter — unknown command';
    case 'none':
      return 'Enter Choose';
  }
}
