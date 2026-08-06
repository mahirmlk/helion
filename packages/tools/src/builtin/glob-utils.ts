export function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^$|[\]\\{}()]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLESTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLESTAR::/g, '.*')
    .replace(/\?/g, '[^/]');
  // A pattern with no slash is a basename match at any depth (ripgrep-style):
  // `*.ts` must match both `a.ts` and `src/sub/a.ts`, not just root-level files.
  if (!glob.includes('/')) {
    return new RegExp(`^(?:.*/)?${escaped}$`);
  }
  return new RegExp(`^${escaped}$`);
}
