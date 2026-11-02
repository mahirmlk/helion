import type { AgentEvent } from '@helion/agent-core';
import { type FileStore, SpeculativeVfs } from '@helion/fs';
import { StreamingEditCoordinator } from '@helion/tools';

export type EditGhostCallbacks = {
  onToolCallDelta: (info: {
    id: string;
    name: string;
    argumentsBuffer: string;
  }) => Promise<void>;
  onToolCallEnd: (info: { id: string; name: string; arguments: unknown }) => Promise<void>;
  reset: () => void;
};

export function createEditGhostCallbacks(
  fileStore: FileStore | undefined,
  emit: (event: AgentEvent) => void,
): EditGhostCallbacks {
  const coordinator =
    fileStore === undefined
      ? undefined
      : new StreamingEditCoordinator(new SpeculativeVfs(fileStore));
  const publish = (preview: Awaited<ReturnType<StreamingEditCoordinator['onDelta']>>): void => {
    if (preview === null) return;
    emit({ type: 'edit_ghost', ...preview });
  };
  return {
    onToolCallDelta: async (info) => {
      try {
        publish((await coordinator?.onDelta(info)) ?? null);
      } catch {
        return;
      }
    },
    onToolCallEnd: async (info) => {
      try {
        publish((await coordinator?.onEnd(info)) ?? null);
      } catch {
        return;
      }
    },
    reset: () => coordinator?.reset(),
  };
}
