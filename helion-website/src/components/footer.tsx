import Link from 'next/link';
import Image from 'next/image';
import { ArrowUp, ArrowUpRight, Github } from 'lucide-react';
import { links as destinations, repo } from '@/lib/product';

const columns = [
  {
    title: 'Product',
    links: [
      ['Helion CLI', '/product/cli'],
      ['Helion Desktop', '/product/desktop'],
      ['Features', '/#features'],
      ['Interactive demo', '/#demo'],
    ],
  },
  {
    title: 'Resources',
    links: [
      ['Quick start', destinations.quick],
      ['Documentation', '/#docs'],
      ['Model setup', '/#models'],
      ['Tool permissions', destinations.policy],
    ],
  },
  {
    title: 'Project',
    links: [
      ['Changelog', destinations.changes],
      ['Contributing', destinations.prerequisites],
      ['Report a bug', destinations.issues],
      ['Report a security issue', destinations.security],
    ],
  },
];

export function Footer() {
  return (
    <footer>
      <div className="footer-landscape">
        <Image src="/mountain-landscape.png" alt="" fill sizes="(max-width: 959px) 1400px, 100vw" />
      </div>
      <div className="wrap">
        <div className="footer-grid">
          <div className="signature">
            <Link href="/">
              <span className="mark" />
              Helion
            </Link>
            <p>A local-first coding agent for your terminal and desktop.</p>
            <a href={repo}>
              <Github size={17} />
              View on GitHub <ArrowUpRight size={15} />
            </a>
          </div>
          {columns.map(({ title, links }) => (
            <div key={title} className="footer-group">
              <h3>{title}</h3>
              {links.map(([label, href]) => (
                <Link href={href} key={label}>
                  {label}
                </Link>
              ))}
            </div>
          ))}
        </div>
        <div className="colophon">
          <span>© {new Date().getFullYear()} Helion contributors</span>
          <a href={destinations.license}>MIT License</a>
          <a href="#top">
            Back to top <ArrowUp size={15} />
          </a>
        </div>
      </div>
    </footer>
  );
}
