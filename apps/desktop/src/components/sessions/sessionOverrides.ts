import { saveJson } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';
import type { SessionOverride } from '../../state/slices/workspace.js';

function overridesStorageKey(cwd: string): string {
  return `helion.sessions.${encodeURIComponent(cwd)}`;
}

export function setSessionArchived(sessionId: string, archived: boolean): void {
  const { cwd, sessionOverrides } = useAppStore.getState();
  const current: SessionOverride = sessionOverrides[sessionId] ?? {};
  const overrides: Record<string, SessionOverride> = {
    ...sessionOverrides,
    [sessionId]: { ...current, archived },
  };
  useAppStore.setState({ sessionOverrides: overrides });
  if (cwd.length > 0) saveJson(overridesStorageKey(cwd), overrides);
}
