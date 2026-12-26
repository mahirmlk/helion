'use client';

import {
  ArrowUp,
  Check,
  ChevronRight,
  FileCode2,
  FolderOpen,
  GitBranch,
  MapPin,
  Search,
  Undo2,
  Files,
  GitCompare,
  ListChecks,
  MessageSquare,
  PanelLeft,
  RotateCcw,
} from 'lucide-react';
import { useState } from 'react';
import { files, patch, plan, sampleSearch, source, type View } from '@/lib/demo';
import { useAtlas } from './atlas';

const views = { Chat: MessageSquare, Files, Changes: GitCompare, Tasks: ListChecks };
const prompts = {
  'Explore the code': 'How does search work?',
  'Review changes': 'Review the search fix',
  'Find test gaps': 'Which tests are missing?',
};

function Chat() {
  const {
    state: { planning, draft, answer },
    update,
  } = useAtlas();
  function ask(value: string) {
    if (!value.trim()) return;
    update({ draft: '' });
    if (planning || /plan/i.test(value)) update({ answer: plan.join('\n') });
    else if (/test|coverage/i.test(value))
      update({
        answer: 'The file tests an empty query. Check whitespace and normal searches in Tasks.',
      });
    else if (/review|fix|diff|change|patch/i.test(value)) update({ view: 'Changes' });
    else if (/search|explore|code/i.test(value))
      update({
        answer:
          'Every name includes an empty string. Returning early after trim() prevents blank matches.',
      });
    else update({ answer: 'This sample covers Atlas search. Try “How does search work?”' });
  }
  return (
    <div className="chat">
      <h3>Fix blank searches</h3>
      <p role="status">{answer || 'Fix the city search so a blank query returns no matches.'}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          ask(draft);
        }}
      >
        <input
          autoComplete="off"
          aria-label="Desktop prompt"
          maxLength={150}
          placeholder="Ask about Atlas…"
          value={draft}
          onChange={(event) => update({ draft: event.target.value })}
        />
        <button type="submit" aria-label="Send desktop prompt" disabled={!draft.trim()}>
          <ArrowUp size={18} />
        </button>
      </form>
      <div className="tools">
        {['Build', 'Plan'].map((mode) => (
          <button
            key={mode}
            aria-pressed={planning === (mode === 'Plan')}
            onClick={() => update({ planning: mode === 'Plan' })}
          >
            {mode}
          </button>
        ))}
        {Object.entries(prompts).map(([key, text]) => (
          <button key={key} onClick={() => ask(text)}>
            {key}
          </button>
        ))}
      </div>
    </div>
  );
}

function Checks() {
  const {
    state: { checks },
    check,
  } = useAtlas();
  return (
    <div className="checks">
      <button onClick={check}>
        <ListChecks size={18} /> Check examples
      </button>
      {checks && <strong>{checks.filter((check) => check.passed).length} of {checks.length} passed</strong>}
      {checks && (
        <ul>
          {checks.map(({ label, expected, actual, passed }) => (
            <li key={label} data-pass={passed}>
              <b>
                {passed ? '✓ Pass' : '× Fail'} · {label}
              </b>
              <span>Expected {expected.join(', ') || 'no cities'}</span>
              <span>Actual {actual.join(', ') || 'no cities'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function searchSummary(query: string, applied: boolean) {
  const results = sampleSearch(query, applied);
  if (results.length) return results.join(', ');
  return query.trim() ? 'No matching cities.' : 'Type a city to search.';
}

function Result() {
  const { state: { query, applied }, update } = useAtlas();
  const matches = sampleSearch(query, applied);
  return (
    <div id="result">
      <div className="atlas-sky">
        <h3>Try the search</h3>
        <svg viewBox="0 0 320 62" aria-hidden="true">
          <path fill="#a5ccdd" d="M0 37 30 22 60 30 137 10 232 34 280 22 320 26V62H0Z"/>
          <path fill="#638fa6" d="M0 41h12V20h7v-6h9v22h12v-9h14v9h25V26h20v24h29V19h18v13h13v-8h9v12h38v-9h10v-7h15v21h40V23h10v-9h10v19h29V62H0Z"/>
          <path fill="#173e48" d="M0 44h30v-7h21V22l4-5 6-17 6 17 4 5v23h12v-5h28v8h55v-8h39v-8h12v-7h13v15h45v-6h11v12h17v-8h17v24H0Z"/>
          <circle cx="61" cy="29" r="6" fill="#ffe1a2"/>
          <path d="M61 25v4h3M99 54h96M104 49q42-72 84 0m-84 0v-8m84 8v-8m-80 0q38-54 76 0M251 2v20l-15 36m15-36 15 36m-30-24h30m-35 12h40" stroke="#173e48" strokeWidth="3" fill="none"/>
        </svg>
      </div>
      <div className="city-search">
        <label htmlFor="city">Search Atlas by city</label>
        <div className="query-box">
          <Search size={17}/>
          <input id="city" type="search" value={query} autoComplete="off" placeholder="Enter a city"
            onChange={(event) => update({query: event.target.value})} />
        </div>
        <div className="tools">
          <button onClick={() => update({ query: '' })}>Empty query</button>
          <button onClick={() => update({ query: 'Lon' })}>Try Lon</button>
        </div>
        <div role="status">
          <b>{applied ? 'After' : 'Before'} · {matches.length} {matches.length === 1 ? 'match' : 'matches'}</b>
          {matches.length ? (
            <ul aria-label={matches.join(', ')}>
              {matches.map((city) => (
                <li key={city}>
                  <MapPin size={16} />{city}
                </li>
              ))}
            </ul>
          ) : <p>{searchSummary(query, applied)}</p>}
        </div>
      </div>
    </div>
  );
}

function Code({ text }: { text: string }) {
  return (
    <pre tabIndex={0} aria-label="Sample code">
      {text.split('\n').map((line, i) => (
        <span key={i} className={line.startsWith('+') ? 'added' : ''}>
          <span className="number" aria-hidden>{i + 1}</span>
          <span>{line.split(/(\b(?:if|return|export|function|const|string|import|from)\b|\w+(?=\())/g).map((token, j) =>
            j % 2 ? <b key={j}>{token}</b> : token
          )}</span>
        </span>
      ))}
    </pre>
  );
}

function Changes() {
  const { state: { applied }, toggle, update } = useAtlas();
  const [mode, setMode] = useState('Diff');
  return (
    <>
      <h3>Fix blank searches</h3>
      <p>Return an empty list before matching city names when the trimmed query is blank.</p>
      <div className="diff-heading">
        <FileCode2 size={16}/><code>src/search.ts</code>
        <span className="green">+1</span>
        <span>{applied ? 'Applied to sample' : 'Proposed'}</span>
      </div>
      <div className="versions" role="group" aria-label="Compare versions">
        {['Diff', 'Original', 'Fixed'].map((name) => (
          <button key={name} aria-pressed={mode === name} onClick={() => setMode(name)}>{name}</button>
        ))}
      </div>
      <Code text={mode === 'Diff' ? patch : source(files[0], mode === 'Fixed')} />
      <div className="tools">
        <button className="pill" onClick={() => { toggle(); setMode('Diff'); }}>
          {applied ? <Undo2 size={16}/> : <Check size={16}/>}
          {applied ? 'Undo sample fix' : 'Apply sample fix'}
        </button>
        <button onClick={() => update({ file: files[0], view: 'Files' })}>Open file</button>
        <a href="#result">Try the search ↓</a>
      </div>
    </>
  );
}

export function DesktopDemo() {
  const {
    state: { view, file, sidebar, applied, checks },
    update,
    reset,
  } = useAtlas();
  const [revision, setRevision] = useState(0);
  return (
    <div className="surround">
      <div className="app-window">
        <div className="app-bar">
          <button className="sidebar-toggle" aria-label="Show project sidebar"
            aria-pressed={sidebar} onClick={() => update({ sidebar: !sidebar })}>
            <PanelLeft size={17} />
          </button>
          <span className="mark" /> <b>Atlas</b>
          <span className="branch"><GitBranch size={14} /> main</span>
          <span>Simulated workspace</span>
          <button aria-label="Reset desktop demo" title="Reset demo" onClick={() => {
            reset();
            setRevision(revision + 1);
          }}>
            <RotateCcw size={17} />
          </button>
        </div>
        <div className="app-body">
          <div className="rail" data-expanded={sidebar}>
            <div className="views" role="group" aria-label="Workspace view">
              {(Object.keys(views) as View[]).map((tab) => {
                const Icon = views[tab];
                return (
                  <button key={tab} aria-label={tab} aria-pressed={tab === view}
                    onClick={() => update({ view: tab })}>
                    <Icon size={18} /><span>{tab}</span>
                  </button>
                );
              })}
            </div>
            <div className="file-tree">
              <strong><FolderOpen size={16} /> Atlas</strong>
              {files.map((name) => (
                <button key={name} aria-pressed={view === 'Files' && name === file}
                  onClick={() => update({ view: 'Files', file: name })}>
                  <FileCode2 size={14}/>{name}
                </button>
              ))}
            </div>
          </div>
          <div className="workspace">
            {view === 'Chat' && <Chat />}
            {view === 'Files' && (
              <>
                <label>Project file{' '}
                  <select value={file} onChange={(event) => {
                    const selected = files.find((name) => name === event.target.value);
                    if (selected) update({ file: selected });
                  }}>
                    {files.map((name) => <option key={name}>{name}</option>)}
                  </select>
                </label>
                <Code text={source(file, applied)} />
                <button onClick={() => update({ view: 'Changes' })}>View changes</button>
              </>
            )}
            {view === 'Changes' && <Changes key={revision} />}
            {view === 'Tasks' && (
              <>
                <h3>Fix blank searches</h3>
                <p>{applied ? 'Applied to sample' : 'Patch ready for review'} · src/search.ts</p>
                <ol className="plan">
                  {plan.map((step) => <li key={step}>{step}</li>)}
                </ol>
                <button onClick={() => update({ view: 'Changes' })}>Review patch <ChevronRight size={16}/></button>
              </>
            )}
            <Checks />
          </div>
          <Result />
        </div>
        <div className="workspace-status">
          <span>{applied ? 'Fix applied' : '1 proposed change'}</span>
          {checks ? checks.filter((item) => item.passed).length + ' of ' + checks.length + ' checks passed' : 'Checks pending'}
        </div>
      </div>
    </div>
  );
}
