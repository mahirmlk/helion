import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Badge, Button, SegmentedControl } from '../../ui/index.js';
import {
  DisabledControl,
  NotYetAvailable,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from './fields.js';
import { prefString } from './prefs.js';

const REASONING_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const AUXILIARY_MODELS = ['Vision', 'Summarization', 'Title generation', 'Compression'] as const;

export function ModelsPage(): React.ReactElement {
  const model = useAppStore((s) => s.model);
  const prefs = useAppStore((s) => s.prefs);
  const reasoning = prefString(prefs, 'reasoning', 'medium');

  return (
    <SettingsPage title="Models">
      <SettingsSection title="Default model">
        <SettingsRow title="Current model" description="Model used by the active session.">
          {model !== null ? <Badge variant="accent">{model}</Badge> : <NotYetAvailable />}
        </SettingsRow>
        <SettingsRow
          title="Change model"
          description="Switch models from the model picker in the header."
        >
          <NotYetAvailable />
        </SettingsRow>
        <SettingsRow
          title="Reasoning effort"
          description="Stored as a preference. Reasoning controls are not yet part of the session runtime."
        >
          <DisabledControl reason="Reasoning effort preferences are not applied by sessions yet.">
            <SegmentedControl
              aria-label="Reasoning effort"
              options={REASONING_OPTIONS}
              value={reasoning === 'low' || reasoning === 'high' ? reasoning : 'medium'}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Auxiliary models">
        <table className="settings-table">
          <thead>
            <tr>
              <th scope="col">Purpose</th>
              <th scope="col">Model</th>
              <th scope="col">
                <span className="visually-hidden">Change</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {AUXILIARY_MODELS.map((purpose) => (
              <tr key={purpose}>
                <td>{purpose}</td>
                <td>Main</td>
                <td>
                  <DisabledControl reason="Not yet available">
                    <Button variant="secondary" size="sm" disabled>
                      Change
                    </Button>
                  </DisabledControl>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="settings-hint">
          Auxiliary tasks currently use the main model for every session.
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
