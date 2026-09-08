import type React from 'react';
import { Button, EmptyState } from '../../ui/index.js';
import { useAppStore } from '../../state/store.js';
import { pickProjectFolder } from '../../lib/project-dialog.js';

export function ProjectsView(): React.ReactElement {
  const startSession = useAppStore((s) => s.startSession);
  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) await startSession(path);
  };
  return (
    <main className="placeholder-view">
      <EmptyState
        title="Projects"
        description="Project management is not yet available. Open a project to start working."
        action={<Button onClick={() => void openProject()}>Open project</Button>}
      />
    </main>
  );
}
