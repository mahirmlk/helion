import type { Tool } from '@helion/agent-core';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Badge, Toggle } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool } from './prefs.js';

type KnownTool = {
  id: string;
  name: string;
  description: string;
  defaultEnabled: boolean;
};

const KNOWN_TOOLS: KnownTool[] = [
  {
    id: 'filesystem',
    name: 'Filesystem',
    description: 'Read, write, and list files in the workspace.',
    defaultEnabled: true,
  },
  {
    id: 'terminal',
    name: 'Terminal',
    description: 'Run shell commands in the project directory.',
    defaultEnabled: true,
  },
  {
    id: 'git',
    name: 'Git',
    description: 'Version control operations.',
    defaultEnabled: true,
  },
  {
    id: 'browser',
    name: 'Browser',
    description: 'Open and interact with web pages.',
    defaultEnabled: false,
  },
  {
    id: 'websearch',
    name: 'Web search',
    description: 'Search the web for documentation and answers.',
    defaultEnabled: true,
  },
];

export function ToolsPage(): React.ReactElement {
  const tools = useAppStore((s) => s.tools);
  const prefs = useAppStore((s) => s.prefs);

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
      <SettingsSection title="Tool preferences">
        <p className="settings-hint">
          These preferences are not applied by the session runtime yet.
        </p>
        {KNOWN_TOOLS.map((tool) => (
          <SettingsRow key={tool.id} title={tool.name} description={tool.description}>
            <DisabledControl reason="Tool preferences are not applied by sessions yet.">
              <Toggle
                checked={prefBool(prefs, `tool:${tool.id}`, tool.defaultEnabled)}
                disabled
                onChange={() => undefined}
              />
            </DisabledControl>
          </SettingsRow>
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}
