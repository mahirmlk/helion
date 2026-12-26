import { links } from '@/lib/product';
import { ModelRoute } from '../model-route';

const endpoints = [
  {
    name: 'Local endpoint',
    local: true,
    destination: 'http://127.0.0.1:11434/v1',
    needs: 'A running model server and a model your hardware can run.',
    receives:
      'Ollama on this computer receives the request. A self-hosted server on another machine is remote.',
    examples: 'Ollama, LM Studio or vLLM on your computer.',
    check: 'Model size, endpoint address and any external tools.',
    action: 'Set up a local model',
    href: links.quick + '#configure',
  },
  {
    name: 'Hosted endpoint',
    local: false,
    destination: 'https://api.anthropic.com',
    needs: 'A provider account and an API key where required.',
    receives: 'The provider receives your prompt and included context, such as code from the file you’re editing.',
    examples: 'OpenAI, Anthropic or Groq.',
    check: 'Provider pricing, data handling and which parts of the project you include.',
    action: 'Configure a provider',
    href: links.models,
  },
];

export function ModelsSection() {
  return (
    <section id="models" className="wrap grid">
      <div>
        <div className="eyebrow">Model setup</div>
        <h2>
          Where does your <em>code go?</em>
        </h2>
        <p>Choose the endpoint that fits your project.</p>
        <p>Check <code>baseURL</code> in <code>models.yaml</code> to see where Helion sends a request. Compare these two examples.</p>
      </div>
      {endpoints.map((endpoint) => (
        <div key={endpoint.name} className="endpoint">
          <div>
            <ModelRoute local={endpoint.local} />
            <h3>{endpoint.name}</h3>
            <code>{endpoint.destination}</code>
          </div>
          <dl>
            <div>
              <dt>What do I need?</dt>
              <dd>{endpoint.needs}</dd>
            </div>
            <div>
              <dt>What receives my prompt?</dt>
              <dd>{endpoint.receives}</dd>
            </div>
            <div>
              <dt>Examples</dt>
              <dd>{endpoint.examples}</dd>
            </div>
            <div>
              <dt>What should I check?</dt>
              <dd>{endpoint.check}</dd>
            </div>
          </dl>
          <a href={endpoint.href}>{endpoint.action} ↗</a>
        </div>
      ))}
      <div className="model-note">
        Session history is stored locally. Connected tools and remote servers can still send data
        outside your machine.
        <div>
          <a href={links.models}>Configuration reference</a> ·{' '}
          <a href={links.security}>Security policy</a>
        </div>
      </div>
    </section>
  );
}
