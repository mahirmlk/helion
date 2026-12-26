'use client';

import { useAtlas } from './atlas';

export function SessionPreview() {
  const { state: { applied, checks, file } } = useAtlas();
  return (
    <div className="session-preview">
      <b>Atlas demo · Fix blank searches</b>
      <code>{file}</code>
      {applied ? 'Fix applied' : 'Patch proposed'} · {checks
        ? checks.filter((check) => check.passed).length + ' of ' + checks.length + ' checks passed'
        : 'Checks pending'}
    </div>
  );
}
