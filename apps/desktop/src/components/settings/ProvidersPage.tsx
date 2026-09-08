import { useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Badge, Button, Dialog, Input, StatusDot } from '../../ui/index.js';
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

export function maskCredential(key: string): string {
  if (key.length <= 8) return '\u2022\u2022\u2022\u2022';
  return `${key.slice(0, 3)}\u2022\u2022\u2022\u2022${key.slice(-4)}`;
}

export function ProvidersPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const setPref = useAppStore((s) => s.setPref);
  const clearPref = useAppStore((s) => s.clearPref);

  const [connectProvider, setConnectProvider] = useState<Provider | null>(null);
  const [keyDraft, setKeyDraft] = useState('');

  const openConnect = (provider: Provider): void => {
    setConnectProvider(provider);
    setKeyDraft('');
  };

  const saveCredential = (): void => {
    if (connectProvider === null) return;
    const trimmed = keyDraft.trim();
    if (trimmed.length === 0) return;
    setPref(`providerKey:${connectProvider.id}`, trimmed);
    setConnectProvider(null);
    setKeyDraft('');
  };

  const removeCredential = (provider: Provider): void => {
    clearPref(`providerKey:${provider.id}`);
  };

  return (
    <SettingsPage title="Providers">
      <p className="settings-hint">
        API keys are stored locally on this device. They are never shown in full and never synced.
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
                    <StatusDot tone="success" label="Key saved locally" /> Key saved locally ·{' '}
                    {maskCredential(stored)}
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
                    <Badge variant="info">Key saved locally</Badge>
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
                  <Button variant="secondary" size="sm" onClick={() => openConnect(provider)}>
                    Connect
                  </Button>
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

      <Dialog
        open={connectProvider !== null}
        onClose={() => setConnectProvider(null)}
        title={`Connect ${connectProvider?.name ?? ''}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConnectProvider(null)}>
              Cancel
            </Button>
            <Button onClick={saveCredential} disabled={keyDraft.trim().length === 0}>
              Save key
            </Button>
          </>
        }
      >
        <Input
          aria-label={`${connectProvider?.name ?? 'Provider'} API key`}
          type="password"
          placeholder="Paste API key"
          value={keyDraft}
          onChange={(event) => setKeyDraft(event.target.value)}
        />
        <p className="settings-hint">
          The key is saved to local app storage. Connection testing is not available yet.
        </p>
      </Dialog>
    </SettingsPage>
  );
}
