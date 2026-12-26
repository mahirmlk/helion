import { ArrowUpRight } from 'lucide-react';
import { links } from '@/lib/product';

const guides = [
  ['Quick start', links.quick],
  ['Slash commands', links.commands],
  ['Desktop setup', links.desktopGuide],
  ['Models & providers', links.models],
  ['Tool permissions', links.policy],
  ['Custom commands', links.custom],
];

export function DocsSection() {
  return (
    <section className="wrap docs" id="docs">
      <h2>Documentation</h2>
      <div>
        {guides.map(([name, path]) => (
          <a key={path} href={path}>
            {name}
            <ArrowUpRight size={17} />
          </a>
        ))}
      </div>
    </section>
  );
}
