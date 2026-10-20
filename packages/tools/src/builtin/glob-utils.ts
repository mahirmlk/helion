export function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^$|[\]\\{}()]/g, '\\$&')
    // `**/` matches zero or more path segments, so `src/**/*.ts` matches
    // `src/a.ts` as well as `src/nested/deep.ts` (standard glob semantics).
    .replace(/\*\*\//g, '::GLOBSTAR_SEG::')
    .replace(/\*\*/g, '::GLOBSTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/::GLOBSTAR_SEG::/g, '(?:[^/]*/)*')
    .replace(/::GLOBSTAR::/g, '.*');
  // A pattern with no slash is a basename match at any depth (ripgrep-style):
  // `*.ts` must match both `a.ts` and `src/sub/a.ts`, not just root-level files.
  if (!glob.includes('/')) {
    return new RegExp(`^(?:.*/)?${escaped}$`);
  }
  return new RegExp(`^${escaped}$`);
}
