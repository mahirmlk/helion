'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ChevronDown, Github, Menu, Monitor, Terminal, X } from 'lucide-react';
import { links, repo } from '@/lib/product';

export function Navigation() {
  const [menu, setMenu] = useState<'products' | 'mobile' | null>(null);
  const bar = useRef<HTMLElement>(null);
  const products = useRef<HTMLButtonElement>(null);
  const mobile = useRef<HTMLButtonElement>(null);
  const expanded = menu === 'products';
  const mobileOpen = menu === 'mobile';

  useEffect(() => {
    function resizeBar() {
      bar.current?.toggleAttribute('data-compact', window.scrollY > 64);
    }
    function focusDemo() {
      if (location.hash !== '#demo') return;
      const review = document.getElementById('review-fix');
      review?.focus({ preventScroll: true });
      review?.scrollIntoView({ block: 'nearest' });
    }
    resizeBar();
    window.addEventListener('scroll', resizeBar, { passive: true });
    window.addEventListener('hashchange', focusDemo);
    return () => {
      window.removeEventListener('scroll', resizeBar);
      window.removeEventListener('hashchange', focusDemo);
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !bar.current?.contains(event.target)) {
        (menu === 'mobile' ? mobile : products).current?.focus({ preventScroll: true });
        setMenu(null);
      }
    }
    const narrow = window.matchMedia('(max-width: 959px)');
    function close() {
      setMenu(null);
    }
    document.addEventListener('pointerdown', dismiss);
    narrow.addEventListener('change', close);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      narrow.removeEventListener('change', close);
    };
  }, [menu]);

  return (
    <header
      ref={bar}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menu) {
          (mobileOpen ? mobile : products).current?.focus();
          setMenu(null);
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null);
      }}
    >
      <div
        className="mast"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('a')) setMenu(null);
        }}
      >
        <Link className="brand" href="/">
          <span className="mark" />
          Helion
        </Link>
        <nav id="navigation" aria-label="Main" data-open={mobileOpen}>
          <div
            className="product-menu"
            onBlur={(event) => {
              if (expanded && !event.currentTarget.contains(event.relatedTarget)) setMenu(null);
            }}
          >
            <button
              ref={products}
              aria-controls="products"
              aria-expanded={expanded}
              onClick={() => setMenu(expanded ? null : 'products')}
            >
              Products <ChevronDown size={15} />
            </button>
            <div id="products" className="product-list">
              <Link href="/product/cli">
                <Terminal size={21} />
                <span>
                  CLI<small>Work in your terminal</small>
                </span>
              </Link>
              <Link href="/product/desktop">
                <Monitor size={21} />
                <span>
                  Desktop<small>Review files and changes</small>
                </span>
              </Link>
            </div>
          </div>
          <Link href="/#features">Features</Link>
          <Link href="/#docs">Docs</Link>
          <a href={links.changes}>Changelog</a>
          <a className="mobile-repo" href={repo}>
            GitHub <ArrowUpRight size={15} />
          </a>
        </nav>
        <div className="links">
          <a className="github" href={repo}>
            <Github size={17} />
            GitHub
          </a>
          <a className="pill" href="#start">
            <span>Get started</span>
            <span>Start</span> <ArrowUpRight size={16} />
          </a>
          <button
            className="menu"
            ref={mobile}
            aria-label={mobileOpen ? 'Close menu' : 'Menu'}
            aria-controls="navigation"
            aria-expanded={mobileOpen}
            onClick={() => {
              if (!mobileOpen)
                requestAnimationFrame(() =>
                  bar.current?.querySelector<HTMLAnchorElement>('#navigation a')?.focus(),
                );
              setMenu(mobileOpen ? null : 'mobile');
            }}
          >
            {mobileOpen ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  );
}
