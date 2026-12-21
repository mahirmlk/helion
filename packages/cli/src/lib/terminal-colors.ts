export function supportsTruecolor(env: Readonly<Record<string, string | undefined>>): boolean {
  if (env.NO_COLOR || env.TERM === 'dumb' || env.FORCE_COLOR === '0') return false;
  return Boolean(
    env.WT_SESSION || env.FORCE_COLOR === '3' || /truecolor|24bit/i.test(env.COLORTERM ?? ''),
  );
}
