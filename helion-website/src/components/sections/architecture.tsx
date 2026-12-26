import { type Product } from '@/lib/product';

const workflows = {
  CLI: [
    ['helion doctor', 'Check provider connectivity and configuration before a session.'],
    [
      'helion run -p "Explain the search index"',
      'Ask a focused question directly from your shell.',
    ],
    ['helion resume <id>', 'Continue a session from your local history.'],
    ['helion replay <id>', 'Walk through an earlier run to see the actions Helion took.'],
  ],
  Desktop: [
    [
      'Projects & sessions',
      'Open a project folder, then start a chat or resume work from the sidebar.',
    ],
    [
      'Search & files',
      'Use the search field to jump to project files and inspect the code alongside your conversation.',
    ],
    [
      'Build & Plan',
      'Outline a change in Plan mode or use Build to let Helion work within your tool permissions.',
    ],
    [
      'Activity & outputs',
      'Follow tool activity, inspect file changes, and see which outputs a run actually wrote.',
    ],
  ],
};

export function ArchitectureSection({ product }: { product: Product }) {
  return (
    <section className="workflow">
      <div className="wrap">
        <h2>{product === 'CLI' ? 'Shell commands' : 'Inside the workspace'}</h2>
        {workflows[product].map(([name, body]) => (
          <div key={name}>
            {product === 'CLI' ? <code>{name}</code> : <b>{name}</b>}
            <p>{body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
