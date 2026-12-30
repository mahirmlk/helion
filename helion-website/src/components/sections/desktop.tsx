import { ArrowRight, Monitor } from 'lucide-react';
import Link from 'next/link';
import { DesktopDemo } from '../desktop-demo';
import { links } from '@/lib/product';

export function DesktopSection({ detail = false }) {
  const Heading = detail ? 'h1' : 'h2';
  return (
    <section id="desktop" tabIndex={-1} className="wrap desktop">
      <div className="eyebrow">
        <Monitor size={18} /> Helion Desktop
      </div>
      <div className="desktop-heading">
        <Heading>
          Review the <em>change.</em>
        </Heading>
        {detail ? (
          <a className="text-link" href="#start-desktop">
            Get Desktop <ArrowRight />
          </a>
        ) : (
          <Link className="text-link" href="/product/desktop">
            Explore Desktop <ArrowRight />
          </Link>
        )}
      </div>
      <p>Inspect the patch in Atlas, then try the same search before and after.</p>
      <noscript>
        With the fix, blank input returns no cities and Lon still finds London.{' '}
        <a href={links.desktopGuide}>Desktop guide</a>
      </noscript>
      <DesktopDemo />
    </section>
  );
}
