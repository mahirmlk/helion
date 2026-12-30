'use client';

import * as Tabs from '@radix-ui/react-tabs';
import { ChevronDown, Download, Monitor, Terminal } from 'lucide-react';
import { useState } from 'react';
import { type Downloads, installCommand, managers, platforms } from '@/lib/downloads';
import { links, type Product, release, repo } from '@/lib/product';
import { CopySteps } from '../copy-steps';

const managerNames = Object.keys(managers) as (keyof typeof managers)[];

function PackageMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" aria-hidden="true" fill="currentColor">
      <path d="M0 0h5v5H0zM6 0h5v5H6zM12 0h5v5h-5zM12 6h5v5h-5z" />
      <path opacity=".65" d="M6 6h5v5H6zM0 12h5v5H0zM6 12h5v5H6zM12 12h5v5h-5z" />
    </svg>
  );
}

function InstallCards({ downloads }: { downloads: Downloads }) {
  const [os, setOS] = useState<string>(platforms[0].os);
  const [manager, setManager] = useState<keyof typeof managers>('pnpm');
  const platform = platforms.find((item) => item.os === os) ?? platforms[0];
  const build = downloads?.builds.find((item) => item.os === os);
  const command = installCommand(manager, platform.package, build?.package);
  const shell = os === 'Windows' ? 'PowerShell' : 'your terminal';

  return (
    <div className="instructions">
      <div data-product="CLI">
        <label className="platform-picker">
          <span className="sr-only">CLI platform</span>
          <select value={os} onChange={(event) => setOS(event.currentTarget.value)}>
            {platforms.map((item) => <option key={item.os} value={item.os}>{item.label}</option>)}
          </select>
          <ChevronDown size={15} aria-hidden />
        </label>
        <Tabs.Root className="install-card" value={manager} onValueChange={(name) => {
          const selected = managerNames.find((item) => item === name);
          if (selected) setManager(selected);
        }}>
          <div className="install-bar">
            <PackageMark />
            <Tabs.List aria-label="Package manager">
              {managerNames.map((name) => (
                <Tabs.Trigger key={name} value={name}>{name}</Tabs.Trigger>
              ))}
            </Tabs.List>
            <CopySteps key={command} steps={command} />
          </div>
          {managerNames.map((name) => (
            <Tabs.Content key={name} value={name} className="install-line">
              <span aria-hidden>$</span><code>{command}</code>
            </Tabs.Content>
          ))}
        </Tabs.Root>
        <p>
          {!build?.package && (
            <>
              <strong>Unsigned CI build.</strong> Sign in to <a href={links.staging}>GitHub Actions</a>.
              Download and extract <code>helion-cli-{platform.directory}</code> under Artifacts.
              Run this command in {shell} beside the <code>.tgz</code>. Builds expire after 7 days.{' '}
            </>
          )}
          Requires Node.js 20+{manager === 'yarn' && ' and Yarn Classic'}.
          {build?.archive && <> <a href={build.archive}>Download {build.format}</a></>}
        </p>
      </div>
      <div data-product="Desktop">
        <Tabs.Root className="install-card" value={os} onValueChange={setOS}>
          <div className="install-bar">
            <Monitor size={18} aria-hidden />
            <Tabs.List aria-label="Desktop platform">
              {platforms.map((item) => (
                <Tabs.Trigger key={item.os} value={item.os}>{item.os}</Tabs.Trigger>
              ))}
            </Tabs.List>
            <a className="desktop-download" href={build?.installers[0]?.url ?? links.staging}
              aria-label={build?.installers.length ? 'Download Helion for ' + os : 'View unsigned builds on GitHub'}>
              <Download size={18} aria-hidden />
            </a>
          </div>
          {platforms.map((item) => {
            const installers = downloads?.builds.find((entry) => entry.os === item.os)?.installers;
            return (
              <Tabs.Content key={item.os} value={item.os} className="install-line" forceMount>
                {installers?.length ? installers.map(({ format, url }) => (
                  <a key={format} href={url}>Download {format}</a>
                )) : <a href={links.staging}>View {item.os} builds on GitHub ↗</a>}
                {!installers?.length && <span>{item.installers.map(([format]) => format).join(' / ')}</span>}
              </Tabs.Content>
            );
          })}
        </Tabs.Root>
        <p>
          {platform.label} · {build?.installers.length ? 'Helion Desktop ' + release.version : (
            <>
              <strong>Unsigned CI build.</strong> Sign in to GitHub and look for{' '}
              <code>helion-desktop-{os === 'macOS' ? 'darwin' : platform.directory}</code> under Artifacts.
              Builds expire after 7 days.
            </>
          )}
        </p>
      </div>
      <noscript><a href={downloads ? repo + '/releases' : links.staging}>See all platforms on GitHub ↗</a></noscript>
    </div>
  );
}

export function CTASection({ initial = 'CLI', downloads = null }: { initial?: Product; downloads?: Downloads }) {
  return (
    <section id="start" data-default={initial}>
      <span id="get-started" className="alias" />
      <span id="start-cli" className="alias" />
      <span id="start-desktop" className="alias" />
      <div className="wrap grid">
        <div>
          <div className="eyebrow">{downloads?.preview ? 'Unsigned developer preview' : downloads ? 'Release' : release.status} · {release.version}</div>
          <h2>Get <em>Helion.</em></h2>
          <div className="choices">
            <a href="#start-cli"><Terminal size={18} /> CLI</a>
            <a href="#start-desktop"><Monitor size={18} /> Desktop</a>
          </div>
          {downloads && <a href={downloads.checksums}>SHA-256 checksums</a>}
          {downloads?.preview && <p>These builds are unsigned. Windows and macOS may block the installer.</p>}
        </div>
        <InstallCards downloads={downloads} />
      </div>
    </section>
  );
}
