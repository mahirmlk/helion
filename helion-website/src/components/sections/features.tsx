import { Minus, Plus } from 'lucide-react';
import { plan, task } from '@/lib/demo';
import { links, repo } from '@/lib/product';
import { SessionPreview } from '../session-preview';
import { Engine } from '../engine';

const features = [
  {
    layer: 'Models',
    title: 'Choose where your code goes',
    body: 'Set the default provider in models.yaml. Switch for a single run with the --model flag.',
    example: 'Ollama      127.0.0.1:11434/v1\nAnthropic   api.anthropic.com',
    label: 'Compare model options',
    href: '#models',
  },
  {
    layer: 'Planning',
    title: 'Plan before editing',
    body: 'Use /plan in the CLI or Plan mode in Desktop. Review the steps, revise them or stop before Helion edits a file.',
    example: [task, ...plan].join('\n'),
    label: 'CLI guide',
    href: links.commands,
  },
  {
    layer: 'Permissions',
    title: 'Set boundaries for tools',
    body: 'Helion checks each tool call against your rules. This permissions.json example lets Helion read the file and asks before it edits src/search.ts.',
    example: '{ "allow": ["Read"], "ask": ["Edit"] }',
    label: 'Tool permissions',
    href: links.policy,
  },
  {
    layer: 'Sessions',
    title: 'Pick up a previous session',
    body: 'The CLI and Desktop share a local SQLite history. Find a session ID and resume it from the terminal.',
    example: 'helion sessions list\nhelion resume <session-id>',
    label: 'Resume a session',
    href: links.quick,
  },
  {
    layer: 'Tools',
    title: 'Extend your workspace',
    body: 'Connect the GitHub MCP server to look up issues. Review the token’s repository access before enabling it. Run /mcp to inspect the tools Helion loaded.',
    example: '@modelcontextprotocol/server-github\nmcp_github_list_issues',
    label: 'Configure MCP',
    href: links.mcp,
  },
];

export function FeaturesSection() {
  return (
    <section id="features">
      <div className="wrap grid">
        <div>
          <div className="eyebrow">Features</div>
          <h2>Under the <em>hood.</em></h2>
          <Engine layers={features.map(({ layer }) => layer)} />
          <p>One agent core handles planning, tool calls and saved sessions in both interfaces.</p>
        </div>
        <div className="topics">
          {features.map(({ layer, title, body, example, label, href }, i) => (
            <details name="features" key={layer} data-layer={layer} open={i === 0}>
              <summary>
                {title}
                <Plus size={20} />
                <Minus size={20} />
              </summary>
              <p>{body}</p>
              {layer === 'Sessions' && <SessionPreview />}
              <pre>{example}</pre>
              <a href={href}>{label} ↗</a>
              {layer === 'Tools' && (
                <a href={repo + '/blob/main/examples/mcp/github-issues.json'}>GitHub example ↗</a>
              )}
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
