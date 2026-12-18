import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { FilesView } from './FilesView.js';
import { MonacoShell } from './MonacoShell.js';
import './files.css';

export function FilesWorkspace(): React.ReactElement {
  return (
    <div className="files-workspace" data-testid="files-workspace">
      <PanelGroup direction="horizontal" autoSaveId="helion-files-workspace">
        <Panel defaultSize={26} minSize={16} maxSize={40}>
          <FilesView />
        </Panel>
        <PanelResizeHandle className="subtle-divider" />
        <Panel defaultSize={74} minSize={40}>
          <MonacoShell />
        </Panel>
      </PanelGroup>
    </div>
  );
}
