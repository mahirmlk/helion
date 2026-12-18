import type { Tool } from '@helion/agent-core';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Badge } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

/**
 * Exactly the tools registered for the active session. Availability is
 * governed by session permissions and sandbox policy — there are no
 * per-tool on/off preference switches in this build.
 */
export function ToolsPage(): React.ReactElement {
  const tools = useAppStore((s) => s.tools);

  return (
    <SettingsPage title="Tools">
      {tools.length > 0 ? (
        <SettingsSection title="Registered this session">
          <table className="settings-table">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">Description</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((tool: Tool) => (
                <tr key={tool.name}>
                  <td>{tool.name}</td>
                  <td>{tool.description}</td>
                  <td>
                    <Badge variant="success">Active</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </SettingsSection>
      ) : null}
      <SettingsSection title="Availability">
        <SettingsRow
          title="What decides availability"
          description="Each call is authorized by the permission engine and contained by the OS sandbox where configured. Shell availability depends on the operating system probe."
        >
          <span>Permissions + sandbox</span>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
