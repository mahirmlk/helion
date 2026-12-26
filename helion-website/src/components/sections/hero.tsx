import { ArrowDown, ArrowRight } from 'lucide-react';
import Image from 'next/image';

export function HeroSection() {
  return (
    <section className="hero">
      <div className="wrap">
        <div className="hero-copy">
          <div className="eyebrow">Open source</div>
          <h1>
            AI coding,{' '}
            <em className="phrases">
              <span>on your terms.</span>
              <span aria-hidden>in your shell.</span>
              <span aria-hidden>on Desktop.</span>
            </em>
          </h1>
          <p>
            Tell Helion what’s broken. It reads your code and proposes a fix you can review line
            by line. Run a model locally or use your own API key.
          </p>
          <div className="actions">
            <a className="pill" href="#start">
              Get started <ArrowRight size={18} />
            </a>
            <a className="pill outline" href="#demo">
              Try the demo <ArrowDown size={17} />
            </a>
          </div>
        </div>
      </div>
      <div className="hero-art">
        <Image src="/blue-arch-landscape.png" alt="" fill preload sizes="100vw" />
      </div>
    </section>
  );
}
