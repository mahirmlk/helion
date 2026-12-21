import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { useAppStore } from '../../state/store.js';
import { FilesView } from './FilesView.js';
import { MonacoShell } from './MonacoShell.js';
import './files.css';

export function FilesWorkspace(): React.ReactElement {
  const hasProject = useAppStore((s) => Boolean(s.cwd));
  if (!hasProject) return <FilesView />;

  return (
    <div className="files-workspace" data-testid="files-workspace">
      <PanelGroup direction="horizontal" autoSaveId="helion-files-workspace">
        <Panel defaultSize={32} minSize={20} maxSize={50}>
          <FilesView />
        </Panel>
        <PanelResizeHandle className="subtle-divider" />
        <Panel defaultSize={68} minSize={40}>
          <MonacoShell />
        </Panel>
      </PanelGroup>
    </div>
  );
}
