import Link from 'next/link';
import { ArrowRight, TerminalSquare } from 'lucide-react';
import { Terminal } from '../terminal-animation';
import { links } from '@/lib/product';

export function CLISection({ detail = false }) {
  const Heading = detail ? 'h1' : 'h2';
  return (
    <section className="cli" id="demo">
      <span id="cli" className="alias" />
      <div className="wrap grid">
        <div className="intro">
          <div className="eyebrow">
            <TerminalSquare size={18} /> Helion CLI
          </div>
          <Heading>
            Start in the <em>terminal.</em>
          </Heading>
          <p>
            Atlas returns every city when the search is blank. Ask Helion to trace the bug and
            propose a fix.
          </p>
          {detail ? (
            <a className="text-link" href="#start-cli">
              Install the CLI <ArrowRight />
            </a>
          ) : (
            <Link className="text-link" href="/product/cli">
              Explore the CLI <ArrowRight />
            </Link>
          )}
          <noscript>
            <a href={links.commands}>Read the CLI guide</a>
          </noscript>
        </div>
        <Terminal />
      </div>
    </section>
  );
}
