import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Badge, Button, StatusDot } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefString } from './prefs.js';

type Provider = {
  id: string;
  name: string;
  description: string;
};

const PROVIDERS: Provider[] = [
  { id: 'openai', name: 'OpenAI', description: 'Cloud endpoint configured in the CLI.' },
  { id: 'anthropic', name: 'Anthropic', description: 'Cloud endpoint configured in the CLI.' },
  { id: 'google', name: 'Google', description: 'Cloud endpoint configured in the CLI.' },
  { id: 'openrouter', name: 'OpenRouter', description: 'Cloud endpoint configured in the CLI.' },
];

/**
 * Provider credentials are CLI-side configuration. This page never
 * accepts a key: it reports whether an older build left a saved key in
 * this app's storage (removable here, unused by sessions either way).
 */
export function ProvidersPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const clearPref = useAppStore((s) => s.clearPref);

  return (
    <SettingsPage title="Providers">
      <p className="settings-hint">
        Configure providers and keys with <code>helion connect</code> in the CLI (or your
        environment). Keys are never entered or stored by this desktop form.
      </p>
      <SettingsSection title="Providers">
        {PROVIDERS.map((provider) => {
          const stored = prefString(prefs, `providerKey:${provider.id}`, '');
          const connected = stored.length > 0;
          return (
            <div className="settings-row" key={provider.id}>
              <div className="settings-row-text">
                <span className="settings-row-title">{provider.name}</span>
                {connected ? (
                  <span className="settings-row-description">
                    <StatusDot tone="warning" label="Saved but unused" /> Saved by an older build in
                    plain local storage — not used by sessions. Remove it below.
                  </span>
                ) : (
                  <span className="settings-row-description">
                    <StatusDot tone="neutral" label="Not configured here" /> {provider.description}
                  </span>
                )}
              </div>
              <div className="settings-row-control">
                {connected ? (
                  <>
                    <Badge variant="warning">Saved but unused</Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => clearPref(`providerKey:${provider.id}`)}
                    >
                      Disconnect
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
        <SettingsRow
          title="Active provider"
          description="Sessions use the provider selected in the CLI configuration for the active model."
        >
          <span>CLI configuration</span>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
