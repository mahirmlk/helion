import { ArrowRight, Blocks, FolderGit2, Minus, Monitor, Plus, Terminal } from 'lucide-react';
import { links, type Product, release, repo, setup } from '@/lib/product';
import { type Downloads, localPackages, managers } from '@/lib/downloads';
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

function DownloadList({ product, downloads }: { product: Product; downloads: Downloads }) {
  const cli = product === 'CLI';
  const builds = downloads?.builds.filter((build) => cli ? build.archive : build.installers.length);
  return (
    <div className="downloads">
      {downloads && builds?.length ? (
        <>
          <h3>Download {product}</h3>
          {builds.map((build) => (
            <div key={build.label} className="download-row">
              <span>{build.label}</span>
              {cli ? (
                <a href={build.archive} aria-label={build.label + ' ' + build.format}>{build.format}</a>
              ) : build.installers.map(({ format, url }) => (
                <a key={format} href={url} aria-label={build.label + ' ' + format}>{format}</a>
              ))}
            </div>
          ))}
          {cli && <p>Extract both files and keep the sandbox helper beside the CLI.</p>}
          <a href={downloads.checksums}>SHA-256 checksums</a> ·{' '}
        </>
      ) : (
        <p>
          {cli
            ? 'CLI archives are unavailable here. Build from source, then install locally with npm, pnpm, Bun or Yarn Classic.'
            : 'Windows, macOS and Linux installers are unavailable here. Run Desktop from source below.'}
        </p>
      )}
      <a href={repo + '/releases'}>GitHub releases ↗</a>
    </div>
  );
}

function Command({ label, command }: { label: string; command: string }) {
  return (
    <div className="install">
      <div>{label}<CopySteps steps={command} /></div>
      <pre tabIndex={0} aria-label={label + ' command'}>{command}</pre>
    </div>
  );
}

function PackageCommands({ packages }: { packages?: typeof localPackages }) {
  const local = !packages;
  return (
    <div className={local ? 'packages local' : 'packages'}>
      <h3>{local ? 'Install your local build' : 'Install the CLI'}</h3>
      {local ? (
        <>
          <p>After building the CLI, use Node.js 20+ and npm to package it from the repository root.</p>
          <Command label="Package CLI" command="node scripts/pack-cli.mjs" />
        </>
      ) : <p>Requires Node.js 20+.</p>}
      <p>Choose your platform and run one command. Then run <code>helion doctor</code>.</p>
      {(packages ?? localPackages).map((build) => (
        <details key={build.label} name="platform">
          <summary>{build.label}<Plus /><Minus /></summary>
          {Object.entries(managers).map(([manager, prefix]) => {
            const file = local && (manager === 'Yarn Classic' || manager === 'Bun')
              ? '"$PWD/' + build.package.slice(2) + '"'
              : build.package;
            return <Command key={manager} label={manager} command={prefix + ' ' + file} />;
          })}
        </details>
      ))}
    </div>
  );
}

export function CTASection({ initial = 'CLI', downloads = null }: { initial?: Product; downloads?: Downloads }) {
  const packages = downloads?.builds.flatMap((build) =>
    build.package ? [{ label: build.label, package: build.package }] : [],
  );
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
          <h2>Get <em>Helion.</em></h2>
          <div className="choices">
            <a href="#start-cli"><Terminal size={18} /> CLI</a>
            <a href="#start-desktop"><Monitor size={18} /> Desktop</a>
          </div>
          <div data-product="CLI">
            <DownloadList product="CLI" downloads={downloads} />
            <h3>Build the CLI from source</h3>
            <p>Install Git, Bun and Rust. Helion uses Rust to build its native sandbox helper.
              On Windows, keep <code>helion.exe</code> and <code>helion-sandbox.exe</code> together.</p>
            <div>
              <a href={links.prerequisites + '#prerequisites'}>Prerequisites</a> ·{' '}
              <a href={links.build}>Build guide</a>
            </div>
          </div>
          <div data-product="Desktop">
            <DownloadList product="Desktop" downloads={downloads} />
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
              {product === 'CLI' && !!packages?.length && <PackageCommands packages={packages} />}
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
                  {!packages?.length && <PackageCommands />}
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
