import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Badge, Button, StatusDot } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefString } from './prefs.js';

type Provider = {
  id: string;
  name: string;
};

const PROVIDERS: Provider[] = [
  { id: 'openai', name: 'OpenAI' },
  { id: 'anthropic', name: 'Anthropic' },
  { id: 'google', name: 'Google' },
  { id: 'openrouter', name: 'OpenRouter' },
];

export function ProvidersPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const clearPref = useAppStore((s) => s.clearPref);

  const removeCredential = (provider: Provider): void => {
    clearPref(`providerKey:${provider.id}`);
  };

  return (
    <SettingsPage title="Providers">
      <p className="settings-hint">
        Provider keys entered here are not used by sessions. Configure credentials through the
        supported provider configuration until this connection flow is wired to the sidecar.
      </p>
      <SettingsSection title="Connected providers">
        {PROVIDERS.map((provider) => {
          const stored = prefString(prefs, `providerKey:${provider.id}`, '');
          const connected = stored.length > 0;
          return (
            <div className="settings-row" key={provider.id}>
              <div className="settings-row-text">
                <span className="settings-row-title">{provider.name}</span>
                {connected ? (
                  <span className="settings-row-description">
                    <StatusDot tone="warning" label="Saved but unused" /> Saved locally, not used by
                    sessions
                  </span>
                ) : (
                  <span className="settings-row-description">
                    <StatusDot tone="neutral" label="Not configured" /> Not configured
                  </span>
                )}
              </div>
              <div className="settings-row-control">
                {connected ? (
                  <>
                    <Badge variant="warning">Saved but unused</Badge>
                    <DisabledControl reason="Not yet available">
                      <Button variant="secondary" size="sm" disabled>
                        Test
                      </Button>
                    </DisabledControl>
                    <Button variant="ghost" size="sm" onClick={() => removeCredential(provider)}>
                      Disconnect
                    </Button>
                  </>
                ) : (
                  <DisabledControl reason="Provider credential entry is not connected to sessions yet.">
                    <Button variant="secondary" size="sm" disabled>
                      Connect
                    </Button>
                  </DisabledControl>
                )}
              </div>
            </div>
          );
        })}
      </SettingsSection>

      <SettingsSection title="Default provider">
        <SettingsRow title="Set default" description="Choose which provider new sessions prefer.">
          <DisabledControl reason="Not yet available">
            <Button variant="secondary" size="sm" disabled>
              Set default
            </Button>
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
