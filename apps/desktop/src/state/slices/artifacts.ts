import type { StateCreator } from 'zustand';
import type { AppStore } from '../types.js';

export type ArtifactKind = 'file' | 'image' | 'report' | 'patch' | 'link';

export type Artifact = {
  id: string;
  kind: ArtifactKind;
  title: string;
  path?: string | undefined;
  sessionId?: string | undefined;
  createdAt: number;
};

export type ArtifactsState = {
  artifacts: Artifact[];
  addArtifact(artifact: Artifact): void;
  removeArtifact(id: string): void;
  syncFileArtifacts(paths: string[], sessionId: string | null, now: number): void;
};

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

function fileArtifactId(sessionId: string | null, path: string): string {
  return `file:${sessionId ?? 'local'}:${path}`;
}

export const createArtifactsSlice: StateCreator<AppStore, [], [], ArtifactsState> = (set) => {
  const dismissed = new Map<string, string | undefined>();

  return {
    artifacts: [],

    addArtifact(artifact) {
      set((s) => ({ artifacts: [artifact, ...s.artifacts] }));
    },

    removeArtifact(id) {
      set((s) => {
        const item = s.artifacts.find((a) => a.id === id);
        if (item?.path && fileArtifactId(item.sessionId ?? null, item.path) === id) {
          const record =
            (item.sessionId ?? null) === s.id
              ? s.changeRecords.findLast((r) => r.path === item.path)
              : undefined;
          dismissed.set(id, record?.toolCallId);
        }
        return { artifacts: s.artifacts.filter((a) => a.id !== id) };
      });
    },

    syncFileArtifacts(paths, sessionId, now) {
      set((s) => {
        const known = new Set(s.artifacts.map((a) => a.id));
        const additions: Artifact[] = [];
        for (const path of paths) {
          const id = fileArtifactId(sessionId, path);
          if (known.has(id)) continue;
          if (dismissed.has(id)) {
            const latest =
              sessionId === s.id ? s.changeRecords.findLast((r) => r.path === path) : undefined;
            if (!latest || latest.toolCallId === dismissed.get(id)) continue;
            dismissed.delete(id);
          }
          known.add(id);
          additions.push({
            id,
            kind: 'file',
            title: basename(path),
            path,
            sessionId: sessionId ?? undefined,
            createdAt: now,
          });
        }
        if (additions.length === 0) return {};
        return { artifacts: [...additions.reverse(), ...s.artifacts] };
      });
    },
  };
};
