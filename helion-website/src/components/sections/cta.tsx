import { ArrowRight, Blocks, FolderGit2, Monitor, Terminal } from 'lucide-react';
import { links, type Product, release, setup } from '@/lib/product';
import { CopySteps } from '../copy-steps';

function BuildPath({ product }: { product: Product }) {
  const desktop = product === 'Desktop';
  return (
    <div className="build-path" aria-label="Build sequence">
      <span><FolderGit2 />Source</span>
      <ArrowRight />
      <span><Blocks />{desktop ? 'CLI sidecar' : 'Bun'}</span>
      <ArrowRight />
      <span>{desktop ? <Monitor /> : <Terminal />}{desktop ? 'Tauri app' : 'Helion CLI'}</span>
    </div>
  );
}

export function CTASection({ initial = 'CLI' }: { initial?: Product }) {
  return (
    <section id="start" data-default={initial}>
      <span id="get-started" className="alias" />
      <span id="start-cli" className="alias" />
      <span id="start-desktop" className="alias" />
      <div className="wrap grid">
        <div className="build-intro">
          <div className="eyebrow" id="setup-title">
            {release.status} · {release.version}
          </div>
          <h2>Build with <em>Helion.</em></h2>
          <div className="choices">
            <a href="#start-cli"><Terminal size={18} /> CLI</a>
            <a href="#start-desktop"><Monitor size={18} /> Desktop</a>
          </div>
          <div data-product="CLI">
            <h3>Build the CLI from source</h3>
            <p>Install Git, Bun and Rust. Helion uses Rust to build its native sandbox helper.
              On Windows, keep <code>helion.exe</code> and <code>helion-sandbox.exe</code> together.</p>
            <div>
              <a href={links.prerequisites + '#prerequisites'}>Prerequisites</a> ·{' '}
              <a href={links.build}>Build guide</a>
            </div>
          </div>
          <div data-product="Desktop">
            <h3>Run Desktop from source</h3>
            <p>Install Git, Bun, Rust and the system dependencies for your platform.
              Build the CLI sidecar first. The Tauri app starts it when you open Desktop.</p>
            <div>
              <a href={links.tauri}>Tauri prerequisites</a> ·{' '}
              <a href={links.desktop}>View Desktop source</a>
            </div>
          </div>
        </div>
        <div className="instructions">
          {(['CLI', 'Desktop'] as const).map((product) => (
            <div key={product} data-product={product}>
              <BuildPath product={product} />
              <div className="install">
                <div>
                  <Terminal size={17} /> {product} · Terminal <CopySteps steps={setup[product]} />
                </div>
                <pre tabIndex={0} aria-label={product + ' setup commands'}>
                  {setup[product].split('\n').map((line, i) => (
                    <span key={line}>{i > 0 && '\n'}<b>{line.split(' ')[0]}</b>{line.slice(line.indexOf(' '))}</span>
                  ))}
                </pre>
              </div>
              {product === 'CLI' ? (
                <>
                  <p>After the build, check your environment.</p>
                  {Object.entries(release.doctor).map(([shell, command]) => (
                    <div className="shell" key={shell}>
                      {shell} <code>{command}</code>
                    </div>
                  ))}
                  <a href={links.quick}>Connect a model and launch Helion ↗</a>
                </>
              ) : (
                <a href={links.desktopGuide}>Desktop build instructions ↗</a>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
